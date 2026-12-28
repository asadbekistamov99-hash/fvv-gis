#!/usr/bin/env python3
"""Prepare road data for the OSRM service from the public Geofabrik extract of Uzbekistan."""
import argparse
from datetime import datetime, timezone
import hashlib
from pathlib import Path
import shutil
import struct
import subprocess
import urllib.request
import zlib

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / 'data/routing'
SOURCE = 'https://download.geofabrik.de/asia/uzbekistan-latest.osm.pbf'


def fields(data):
    """(number, value) pairs of a protobuf message; nested messages stay bytes."""
    position = 0

    def varint():
        nonlocal position
        value = shift = 0
        while True:
            byte = data[position]
            position += 1
            value |= (byte & 0x7F) << shift
            if byte < 0x80:
                return value
            shift += 7

    while position < len(data):
        key = varint()
        if key & 7 == 0:
            yield key >> 3, varint()
        elif key & 7 == 2:
            length = varint()
            yield key >> 3, data[position:position + length]
            position += length
        else:
            raise SystemExit('Unexpected OSM PBF header')


def source_date(pbf):
    """The day the OpenStreetMap data was taken, from the header of the file."""
    with pbf.open('rb') as file:
        header = dict(fields(file.read(struct.unpack('>I', file.read(4))[0])))
        blob = dict(fields(file.read(header[3])))
    block = blob[1] if 1 in blob else zlib.decompress(blob[3])
    timestamp = dict(fields(block)).get(32)
    if not timestamp:
        raise SystemExit('The file does not say when its data was taken; pass --source-date YYYY-MM-DD.')
    return datetime.fromtimestamp(timestamp, timezone.utc).date().isoformat()


def download(target):
    part = target.with_suffix('.part')
    digest = hashlib.md5()
    with urllib.request.urlopen(SOURCE, timeout=120) as response, part.open('wb') as output:
        while data := response.read(1024 * 1024):
            output.write(data)
            digest.update(data)
    with urllib.request.urlopen(SOURCE + '.md5', timeout=60) as response:
        expected = response.read().split()[0].decode()
    if digest.hexdigest() != expected:
        raise SystemExit('Checksum mismatch: the download is incomplete; run the command again.')
    part.replace(target)


def save_setting(key, value):
    path = ROOT / '.env'
    lines = [line for line in path.read_text().splitlines() if not line.startswith(f'{key}=')]
    path.write_text('\n'.join([*lines, f'{key}={value}']) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pbf', type=Path, help='Use this reviewed OSM extract instead of downloading one')
    parser.add_argument('--source-date', help='Only when the extract itself does not state its date')
    args = parser.parse_args()
    if not (ROOT / '.env').exists():
        raise SystemExit('Run scripts/init-env.py first.')
    TARGET.mkdir(parents=True, exist_ok=True)
    pbf = TARGET / 'uzbekistan-latest.osm.pbf'
    if args.pbf:
        shutil.copyfile(args.pbf, pbf)
    else:
        download(pbf)
    date = args.source_date or source_date(pbf)
    for command in (['osrm-extract', '-p', '/opt/car.lua', '/data/uzbekistan-latest.osm.pbf'],
                    ['osrm-partition', '/data/uzbekistan-latest.osrm'],
                    ['osrm-customize', '/data/uzbekistan-latest.osrm']):
        subprocess.run([ROOT / 'scripts/compose', 'run', '--rm', '--no-deps', '-v', f'{TARGET}:/data',
                        'osrm', *command], check=True)
    save_setting('OSRM_SOURCE_DATE', date)
    print(f'Road data of {date} is ready. Run scripts/deploy, or restart osrm and api.')


if __name__ == '__main__':
    main()
