# FVV GIS Uzbekistan (Web)

O‘zbekiston uchun mustaqil ishlab chiqilgan **React + TypeScript + Vite + Tailwind CSS** asosidagi offline-first GIS va infratuzilma reyestri veb-ilovasi. Fuqarolar ommaviy xarita va shoshilinch bo‘lmagan murojaatlardan foydalanadi; tekshirilgan xodimlar ruxsatga asoslangan operativ yozuvlar, tekshiruvlar, marshrutlar va sinxronlash navbati bilan ishlaydi.

**Mustaqil loyiha · Rasmiy davlat ilovasi emas.** Rasmiy tasdiq, davlat gerbi yoki dispetcherlik integratsiyasi mavjud deb da’vo qilinmaydi. Sinov yozuvlari `SINTETIK DEMO` deb belgilanadi. Murojaat yuborish `112` yoki shoshilinch xizmatlarga qo‘ng‘iroq qilish o‘rnini bosmaydi.

## Arxitektura va texnologiyalar

- **UI va Navigatsiya**: React 19, TypeScript, Tailwind CSS v4 (yuqori kontrastli maritime-teal/navy palitra, yorug‘/qorong‘i mavzu), Lucide ikonkalari, `Noto Sans` & `Space Grotesk` shriftlari (`uz` / `ru` / `en`).
- **Xarita va GIS**: `maplibre-gl` (OpenFreeMap / OpenStreetMap vektor tayllari) va offline rejim yoki tayl yuklanmaganda avtomatik ishga tushadigan interaktiv HTML5 Canvas kontur xaritasi (14 viloyat, Orol/Aydarko‘l konturlari, proksimallik klasterlash, chiziq/poligon geometriyalar, masofa o‘lchash, tezkor pin qo‘yish, A* maxsus texnika marshrutlash, offline tayl hududini rejalashtirish).
- **Saqlash va offline-first**: Brauzer `localStorage` (`fvv_gis_db_v1`) — 14 hudud, 16 kategoriya, 30 ta sintetik obyekt, tekshiruvlar, marshrutlar, murojaatlar, bildirishnomalar, qoralamalar, offline hududlar, 8 soatlik xodim operativ ruxsati va 409 konflikt yechimi bilan navbat.
- **Geolokatsiya**: Brauzer Geolocation API (GPS topilmasa soxta nuqta qo‘yilmaydi, foydalanuvchiga xabar beriladi).

## Demo hisoblar (OTP: `123456`)

| Rol | Telefon | Imkoniyatlar |
| --- | --- | --- |
| Fuqaro | `+998900000001` | Ommaviy xarita, murojaat yuborish va kuzatish |
| Xodim (ariza) | `+998900000002` | Kutilayotgan ariza holati (`pending_employee`) |
| Tekshirilgan xodim | `+998900000011` | Reyestr, 6 bosqichli obyekt qo‘shish, pasport, sinxronlash |
| Inspektor | `+998900000013` / `+998900000021` | Dala tekshiruvlari va ma’lumotlar nazorati |
| Hudud rahbari | `+998900000031` | Obyekt va operativ marshrutlarni tasdiqlash |
| Tizim administratori | `+998900000099` | To‘liq boshqaruv va tasdiqlash oqimlari |

## Yig‘ish va ishga tushirish

```sh
npm install
npm run dev       # Vite dev server (0.0.0.0:3000)
npm run build     # TypeScript + Vite production build
npm run lint      # ESLint tekshiruvi
npm test          # Birlik testlari
```

## Backend (`services/api`)

FastAPI + PostgreSQL/PostGIS API: telefon/OTP va MFA bilan kirish, serverda tekshiriladigan rollar, tasdiqlash jarayoni, audit, sinxronlash va fayl karantini.

> **Veb-ilova hali bu APIga ulanmagan** — u ma’lumotni brauzer `localStorage`ida saqlaydi va yuqoridagi demo OTP bilan ishlaydi.

Docker, Python 3.12+ va `uv` kerak:

```sh
python scripts/init-env.py          # tasodifiy mahalliy sirlar: .env, .secrets/
scripts/compose up -d db redis
scripts/dev-api                     # migratsiya, demo ma’lumot, DB rollari va API (:8000)
```

- API hujjatlari: `http://localhost:8000/docs`
- API demo hisoblari: `+998900000001`, `…011`–`…013`, `…021`, `…031`, `…099`. OTP har safar yangi yaratiladi va faqat development javobida `dev_otp` sifatida qaytadi.
- Konteynerda API va veb-ilova: `scripts/dev-api` bir marta ishlagandan so‘ng uni to‘xtating (Ctrl+C), keyin `scripts/compose --profile gateway up -d --build` → `http://localhost:8080`
- Testlar (PostGIS kerak): `cd services/api && uv run --env-file ../../.env pytest -q`; skriptlar: `python scripts/test_operations.py`

Operator yo‘riqnomasi: [docs/OPERATIONS.md](docs/OPERATIONS.md) · test natijalari: [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md)
