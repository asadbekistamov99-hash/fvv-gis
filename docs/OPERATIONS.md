# Operator uchun ishga tushirish va tiklash

Bu mustaqil taklif platformasi. Rasmiy FVV tasdig‘i, davlat infratuzilmasiga kirish yoki rasmiy dispetcherlik integratsiyasi mavjud deb hisoblanmaydi.

## Muhitlar va sirlar

`development` faqat sintetik yozuvlar va paroli ochiq demo hisoblar bilan ishlaydi. `staging` va `production` demo hisoblarni rad etadi, alohida ommaviy GIS bazasi identifikatori va shaxsiy S3 saqlashini talab qiladi. Firebase service-account fayli, TLS/host nomi va Android imzolash kalitlari repozitoriyga kiritilmaydi.

Haqiqiy telefonlar, xodim ma’lumotlari yoki murojaatlarni qabul qilishdan oldin operatorning yuridik nomi, aloqa ma’lumotlari, mas’ul jamoasi va tasdiqlangan saqlash siyosati sozlanadi. `REPORT_RETENTION_DAYS`, `AUDIT_RETENTION_DAYS` va `BACKUP_RETENTION_DAYS` uchun avtomatik muddat yo‘q. `LIVE_INTAKE_ENABLED=false` boshlang‘ich holatdir. Mahalliy qonunlar va Google/Firebase orqali ma’lumot uzatish huquqiy ko‘rib chiqiladi.

## Birinchi ishga tushirish

```sh
python3 scripts/init-env.py --production gis.example.uz
```

`.env` ichida to‘ldiring: `GOOGLE_CLIENT_ID` ([qanday olinadi](../README.md#google-orqali-kirishni-sozlash)); `OPERATOR_NAME`, `OPERATOR_CONTACT`, `RESPONSIBLE_TEAM`; `RETENTION_POLICY_REFERENCE`, `RETENTION_POLICY_APPROVED=true`, `REPORT_RETENTION_DAYS`, `AUDIT_RETENTION_DAYS`, `BACKUP_RETENTION_DAYS`; oxirida `LIVE_INTAKE_ENABLED=true`. Bularsiz tizim ochiladi, lekin haqiqiy foydalanuvchi kira olmaydi. Push bildirishnoma ixtiyoriy: `FIREBASE_CREDENTIALS_FILE=/himoyalangan/firebase.json`.

```sh
python3 scripts/fetch-routing.py   # yo‘l ma’lumoti; oyiga bir marta yangilash yetarli
scripts/deploy                     # yig‘ish, migratsiya, DB rollari, fayl ombori, barcha xizmatlar
scripts/compose run --rm --no-deps api python -m app.cli create-organization --name "Tashkilot nomi"
scripts/compose run --rm --no-deps api python -m app.cli create-admin --login admin --name "Ism Familiya"
scripts/compose run -T --rm --no-deps api python -m app.cli import-regions --file - --source "Manba, sana" < viloyatlar.geojson
```

- Birinchi buyruq qaytargan tashkilot IDsini `.env`dagi `REGISTRATION_ORGANIZATION_IDS`ga yozing va `scripts/deploy`ni qayta bering.
- `viloyatlar.geojson` — vakolatli organ tasdiqlagan WGS84 chegaralar; har bir hududda `UZ-TK`, `UZ-SA` kabi ISO kodi (`id`, `ISO3166-2`, `iso_3166_2` yoki `shapeISO`) bo‘lsin. Chegarasi yuklanmagan viloyatga haqiqiy obyekt qabul qilinmaydi.
- `create-admin` vaqtinchalik parolni bir marta ko‘rsatadi. Parolni o‘zingiz tanlash uchun `--ask-password` qo‘shing: buyruq parolni so‘raydi, u ekranga va buyruqlar tarixiga chiqmaydi. `reset-password` ham shuni qabul qiladi.
- Administrator saytda “Kirish” → “Xodim” orqali login va parol bilan kiradi, birinchi kirishda autentifikator ilovasini ulaydi va to‘g‘ridan-to‘g‘ri boshqaruv paneliga o‘tadi. Parolni paneldagi kalit belgisi orqali almashtiradi.
- Administrator parolini unutsa yoki telefonini yo‘qotsa: `scripts/compose run --rm --no-deps api python -m app.cli reset-password --login admin --reset-mfa` (`--reset-mfa` faqat autentifikator yo‘qolganda).
- SMS bilan ishlagan eski versiyadan yangilanganda xodimlarning logini ularning eski telefon raqami (`+998…`) bo‘ladi; parolni administrator beradi. Birinchi administratorga yuqoridagi buyruq bilan yangi parol oling.
- Yangilash: yangi kodni oling va `scripts/deploy`ni qayta bering. Ma’lumot va sozlamalar saqlanadi.

## Bazadagi identifikatorlar

`scripts/deploy` quyidagilarni o‘zi bajaradi; bu bo‘lim qo‘lda sozlash uchun.

Migratsiyalarni bazaga egalik qiluvchi alohida operator identifikatori bilan bajaring. So‘ng:

```sh
cd services/api
uv run --env-file ../../.env python ../../scripts/configure-db-roles.py
```

Bu `.env.runtime` ichiga tasodifiy parollarni yozadi; qiymatlar terminalga chiqarilmaydi. API/worker `fvv_api_login → fvv_runtime`, ommaviy GIS `fvv_public_login → fvv_public`, audit tozalash esa `fvv_retention_login → fvv_retention` orqali ishlaydi. Ilova uchun alohida `.env.application` yaratiladi: faqat API/public URLlar va ruxsat etilgan ilova sozlamalari kiritiladi. Owner, migration, retention va storage-admin kalitlari chiqarib tashlanadi. API/workerga `.env` yoki `.env.runtime`ni to‘liq yuklamang. Compose ham shu chegarani aniq environment allowlist bilan saqlaydi. Konfiguratsiya o‘zgarganda operator buyrug‘i qayta bajariladi. Keyingi migratsiyalarda yangi jadvallarga tegishli ruxsatlar ham migratsiya bilan qo‘shilishi shart.

```sh
uv run --env-file ../../.env.application uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

## Fon vazifalari

`worker` navbatdagi fayllarni ClamAV bilan tekshiradi. `maintenance` har 5 daqiqada qolib ketgan fayllarni, tugallanmagan kirishlarni va o‘chirish navbatini, kuniga bir marta esa tasdiqlangan muddat bo‘yicha murojaatlarni qayta ishlaydi. ClamAV sozlanmaguncha yuklangan fayllar karantindan chiqmaydi. Firebase sozlanmasa, bildirishnomalar ilova ichida saqlanadi; push yetkazilgan deb ko‘rsatilmaydi.

`REGISTRATION_ORGANIZATION_IDS` faqat operator tasdiqlagan tashkilot IDlarini vergul bilan belgilaydi. Staging/productionda bo‘sh qiymat arizachiga tashkilot nomlarini ochmaydi; development/test faqat sintetik katalogdan foydalanadi.

Audit tozalash alohida identifikator talab qiladi va operator schedulerida kuniga bir marta bajariladi; muvaffaqiyatsiz chiqish kodi monitoringga yuborilsin:

```sh
uv run --project services/api python scripts/purge-audit.py
```

Yopilmagan yoki legal-hold belgilangan murojaatlar avtomatik o‘chirilmaydi. O‘chirish avval DB tombstone bilan tranzaksiyada yoziladi, keyin alohida `RETENTION_LEDGER_DIRECTORY`ga fsync orqali chiqariladi va fayllar tozalanadi. Bu katalog shifrlangan hajmda, katalog ruxsati `0700`, fayllari `0600` bo‘lishi kerak. Jurnal DB snapshotlari bilan birga orqaga qaytarilmaydi: yangilangan jurnal mustaqil himoyalangan joyga muntazam nusxalanadi.

## Shifrlangan zaxira

Serverning o‘zida bajariladi; `age` kerak. `scripts/pg_dump` baza konteyneridagi mos versiyani ishlatadi. `RETENTION_LEDGER_DIRECTORY` — `retention_ledger` hajmining serverdagi yo‘li (`docker volume inspect fvv-gis_retention_ledger`). Public age recipient `BACKUP_AGE_RECIPIENT` orqali beriladi; uning private identity kaliti alohida saqlanadi.

```sh
PG_DUMP_PATH=scripts/pg_dump uv run --project services/api python scripts/backup.py --objects s3
# Fayllar mahalliy katalogda bo‘lsa: --objects local
```

Buyruq DB dumpi, shaxsiy fayllar, deletion journal va SHA256 manifestini yaratadi. `retention-ledger-latest.tar.age` eng so‘nggi o‘chirish jurnalidir. Snapshot va eng yangi jurnalni alohida himoyalangan/offsite saqlashga nusxalang. Fayl faqat muvaffaqiyatli `age` shifrlashidan keyin yakuniy nomga o‘tadi. Backup muddatlari operator siyosatidan olinadi. Eng yangi jurnal eski snapshot bilan almashtirilmasin.

## Tiklash mashqi

1. API, worker va schedulerlarni to‘xtating; live intake o‘chiq bo‘lsin.
2. Snapshot manifesti, age identity va snapshotdan keyingi o‘chirishlarni ham qamrab oluvchi **eng yangi** mustaqil jurnalni oling.
3. `RESTORE_DATABASE_URL` yoki `MIGRATION_DATABASE_URL`ni himoyalangan muhit orqali bering; terminal tarixiga parol yozmang.
4. Alohida sinov bazasida quyidagini bajaring:

```sh
RESTORE_MAINTENANCE=true uv run --project services/api python scripts/restore.py \
  --manifest backups/fvv-TIMESTAMP-manifest.json \
  --identity /protected/operator.agekey \
  --latest-ledger /protected/retention-ledger-latest.tar.age \
  --objects local --confirm-database-replacement
```

Buyruq barcha snapshot checksumlarini tekshiradi, arxivdagi link va xavfli yo‘llarni rad etadi, DB/fayllarni tiklaydi va xizmat ochilishidan oldin eng yangi deletion jurnalini qayta qo‘llaydi. Istalgan xatoda xizmatlar yopiq qoladi. So‘ng migratsiya, DB-role himoyasi, ruxsat testlari va tanlangan yozuvlar tekshiriladi. Tiklash sanasi, manba manifesti, natijasi va operator identifikatori tashqi operatsion auditga yoziladi. Faqat tekshirishdan keyin xizmatlar ochiladi.

## Xarita va marshrutlar

`python scripts/fetch-map.py` tekshirilgan SHA256ga mos O‘zbekiston Shortbread MBTiles va OFL shriftini yuklaydi. Geofabrik yangilansa skript checksum mismatch bilan to‘xtaydi; yangi versiyani ko‘rib chiqib, `--sha256` orqali aniq tasdiqlangan checksumni bering. OSM/ODbL va shrift litsenziyasi ko‘rsatiladi. Xususiy infratuzilma basemap tile bazasiga qo‘shilmaydi.

Yo‘l ma’lumoti: `python3 scripts/fetch-routing.py` Geofabrikdan O‘zbekiston OSM faylini yuklab, checksumini tekshiradi, OSRM uchun tayyorlaydi va ma’lumot sanasini `.env`dagi `OSRM_SOURCE_DATE`ga yozadi. Ko‘rib chiqilgan faylni `--pbf` bilan berish mumkin. Taxminan 2–4 GB operativ xotira kerak. Yo‘ldan 5 km dan uzoq nuqtaga marshrut berilmaydi. Bu oddiy yo‘l ma’lumotidir; rahbar tasdig‘i favqulodda sharoitda yo‘l ochiqligini kafolatlamaydi. Manba sanasi va tasdiq muddati ko‘rsatiladi.
