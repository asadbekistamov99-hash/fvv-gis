# FVV GIS Uzbekistan (Web)

O‘zbekiston uchun mustaqil ishlab chiqilgan **React + TypeScript + Vite + Tailwind CSS** asosidagi offline-first GIS va infratuzilma reyestri veb-ilovasi. Fuqarolar ommaviy xarita va shoshilinch bo‘lmagan murojaatlardan foydalanadi; tekshirilgan xodimlar ruxsatga asoslangan operativ yozuvlar, tekshiruvlar, marshrutlar va sinxronlash navbati bilan ishlaydi.

**Mustaqil loyiha · Rasmiy davlat ilovasi emas.** Rasmiy tasdiq, davlat gerbi yoki dispetcherlik integratsiyasi mavjud deb da’vo qilinmaydi. Sinov yozuvlari `SINTETIK DEMO` deb belgilanadi. Murojaat yuborish `112` yoki shoshilinch xizmatlarga qo‘ng‘iroq qilish o‘rnini bosmaydi.

## Arxitektura va texnologiyalar

- **UI va Navigatsiya**: React 19, TypeScript, Tailwind CSS v4 (yuqori kontrastli maritime-teal/navy palitra, yorug‘/qorong‘i mavzu), Lucide ikonkalari, `Noto Sans` & `Space Grotesk` shriftlari (`uz` / `ru` / `en`).
- **Xarita va GIS**: `maplibre-gl` (OpenFreeMap / OpenStreetMap vektor tayllari) va offline rejim yoki tayl yuklanmaganda avtomatik ishga tushadigan interaktiv HTML5 Canvas kontur xaritasi (14 viloyat, Orol/Aydarko‘l konturlari, proksimallik klasterlash, chiziq/poligon (bir necha qismli ham) geometriyalar, masofa o‘lchash, tezkor pin qo‘yish). Relyef, temir yo‘l va bekatlar, velosiped yo‘laklari OSM va ochiq balandlik ma’lumotidan chiziladi; tirbandlik va Street View faqat Google Maps kaliti bilan ishlaydi.
- **Offline xarita**: tanlangan hududning vektor tayllari brauzerda haqiqatda saqlanadi, ilovaning o‘zi ham internetsiz ochiladi (`public/sw.js`, faqat production build). Sun’iy yo‘ldosh tasviri offline saqlanmaydi.
- **Eng yaqin gidrant**: yong‘in joyi xaritada yoki GPS orqali belgilanadi; ishlaydigan gidrantlar haqiqiy yo‘l masofasi bo‘yicha tartiblanadi va eng yaqiniga yo‘l chiziladi. Internet bo‘lmasa, tartib to‘g‘ri chiziq bo‘yicha.
- **Yo‘l topish**: server OSRM xizmati orqali haqiqiy yo‘llar bo‘yicha; yo‘l bo‘yidagi nosoz obyektlar ko‘rsatiladi.
- **Saqlash va offline-first**: Brauzer `localStorage` (`fvv_gis_db_v1`) — 14 hudud, 16 kategoriya, xodim reyestrining offline nusxasi (chiqishda o‘chiriladi), foydalanuvchining o‘z murojaatlari va bildirishnomalari nusxasi (bular ham), yuborilmagan tahrir va murojaat, tekshiruv va fayllar navbati, versiya konflikti yechimi, qoralamalar, offline hududlar, so‘nggi tekshiruvlar va marshrutlar nusxasi.
- **Geolokatsiya**: Brauzer Geolocation API (GPS topilmasa soxta nuqta qo‘yilmaydi, foydalanuvchiga xabar beriladi).

## Kirish

Kirish va rollar backend orqali ishlaydi (pastdagi [Backend](#backend-servicesapi) bo‘limiga qarang). Server bo‘lmasa ommaviy xarita ochiladi, lekin tizimga kirib bo‘lmaydi.

- **Fuqarolar** Google hisobi orqali kiradi; hisob birinchi kirishda o‘zi ochiladi. SMS ishlatilmaydi.
- **Xodimlar** login va parol bilan kiradi. Yangi xodim ariza yuborib login-parolini o‘zi tanlaydi, ichki ma’lumotlar administrator tasdiqlagandan keyin ochiladi. Parolni xodim Profil bo‘limida almashtiradi; unutsa, administrator panelidagi “Yangi parol” vaqtinchalik parol beradi.
- **Administratorlar** login va paroldan tashqari autentifikator ilovasidagi kodni kiritadi (birinchi kirishda sozlanadi). Vercel’dagi baholash nusxasida kod so‘ralmaydi (`ADMIN_MFA_REQUIRED=false`); ishchi serverda uni o‘chirib bo‘lmaydi. Administrator ham xodimlar oynasidan kiradi va panelni “Profil → Admin panel” orqali ochadi; uning sessiyasi brauzer oynasi yopilguncha turadi.
- Bitta loginga 15 daqiqada 10 ta noto‘g‘ri paroldan keyin kirish vaqtincha yopiladi.
- Xodimning operativ ruxsatini (odatda 8 soat) server beradi.

| Demo rol (faqat development server) | Login |
| --- | --- |
| Fuqaro (Google o‘rniga, sinov uchun) | `fuqaro` |
| Tekshirilgan xodim | `xodim-a`, `xodim-b`, `xodim-c` |
| Ma’lumot tekshiruvchisi | `tekshiruvchi` |
| Hudud rahbari | `rahbar` |
| Tizim administratori | `administrator` |

Hammasining paroli: `Demo2026x`. Bu hisoblar staging va production serverda ishlamaydi.

### Google orqali kirishni sozlash

1. [Google Cloud Console](https://console.cloud.google.com/apis/credentials) → **Create credentials → OAuth client ID → Web application**.
2. **Authorized JavaScript origins**ga sayt manzilini yozing: `https://gis.example.uz` (mahalliy sinov uchun `http://localhost` va `http://localhost:3000`).
3. OAuth consent screen (Branding/Audience) bo‘limini to‘ldirib, ilovani **In production** holatiga o‘tkazing; aks holda faqat test foydalanuvchilari kira oladi.
4. Olingan ID (`…apps.googleusercontent.com`) ni `.env`dagi `GOOGLE_CLIENT_ID`ga yozing. Client secret kerak emas.

## Yig‘ish va ishga tushirish

```sh
npm install
npm run dev       # Vite dev server (0.0.0.0:3000)
npm run build     # TypeScript + Vite production build
npm run lint      # ESLint tekshiruvi
npm test          # Birlik testlari
```

## Backend (`services/api`)

FastAPI + PostgreSQL/PostGIS API: Google yoki login-parol va MFA bilan kirish, serverda tekshiriladigan rollar, tasdiqlash jarayoni, audit, sinxronlash va fayl karantini.

> **Serverda:** kirish, rollar, profil, xodim arizalari, obyektlar reyestri (tahrirlash, ko‘rib chiqish, nashr etish) va uning sinxronlanishi, ommaviy xarita obyektlari, murojaatlar (favqulodda nuqtalar va rasmlar bilan), ularga javob va bildirishnomalar, tekshiruvlar, obyekt fayllari, marshrutlar.
>
> Marshrut OSRM xizmati (`OSRM_URL`) bilan haqiqiy yo‘llar bo‘yicha tuziladi va faqat `OSRM_SOURCE_DATE` ko‘rsatilganda tasdiqlanadi; so‘ragan xodim uni o‘zi tasdiqlay olmaydi.

Murojaat yuborish uchun tizimga kirish kerak; tarmoqsiz yozilgani navbatda turadi. Murojaatlarni admin panelida ko‘rib chiqish mumkin; bildirishnomalar ilova ochiqligida har daqiqada yangilanadi. Rasm ClamAV tekshiruvidan (`CLAMAV_HOST`) o‘tmaguncha ochilmaydi.

Obyektni tarmoqsiz tahrirlash mumkin, ko‘rib chiqish va nashr etish esa tarmoq talab qiladi. Nashr etilgan obyekt xodimlarga ko‘rinadi. Forma ichida “Fuqarolar xaritasida ko‘rsatish mumkin” belgilangan bo‘lsa, tekshiruvchi uni pasport sahifasidagi alohida tugma bilan fuqarolarga chiqaradi. Hudud rahbari murojaatlarni Profil bo‘limidan ko‘rib chiqadi.

### Vercel’da sinov nusxasi

`api/index.py` API’ni Vercel’da ishga tushiradi: faqat namunaviy ma’lumot bilan ko‘rib chiqish uchun, haqiqiy server o‘rniga emas.

1. Vercel loyihasi → **Storage → Create Database → Neon (Postgres)** va uni loyihaga ulang (`DATABASE_URL` o‘zi yoziladi).
2. **Settings → Environment Variables**: `ADMIN_LOGIN` va `ADMIN_PASSWORD` (kamida 8 belgi, harf va raqam).
3. **Deployments → Redeploy**. Birinchi so‘rovda jadvallar, demo ma’lumot va bosh administrator yaratiladi.

Cheklovlari: biriktirilgan fayllar saqlanib qolmaydi, demo hisoblarning paroli hammaga ma’lum, haqiqiy ma’lumot qabul qilinmaydi.

### Haqiqiy serverga qo‘yish

Docker o‘rnatilgan server va unga yo‘naltirilgan domen kerak:

```sh
python3 scripts/init-env.py --production gis.example.uz   # .env yaratadi
# .env ichida: GOOGLE_CLIENT_ID, OPERATOR_*, RETENTION_*, *_RETENTION_DAYS, LIVE_INTAKE_ENABLED=true
python3 scripts/fetch-routing.py                          # marshrutlar uchun yo‘l ma’lumoti
scripts/deploy                                            # hammasini ishga tushiradi; yangilash ham shu
```

Birinchi administrator, tashkilot va viloyat chegaralari: [docs/OPERATIONS.md](docs/OPERATIONS.md#birinchi-ishga-tushirish).

### Mahalliy ishlab chiqish

Docker, Python 3.12+ va `uv` kerak:

```sh
python scripts/init-env.py          # tasodifiy mahalliy sirlar: .env
scripts/compose up -d db redis
scripts/dev-api                     # migratsiya, demo ma’lumot, DB rollari va API (:8000)
```

- Veb-ilova: boshqa terminalda `npm run dev`; `/api` so‘rovlari `:8000` ga uzatiladi (`API_PROXY_TARGET` bilan o‘zgaradi)
- API alohida domenda bo‘lsa, build oldidan `VITE_API_URL`ni bering va sayt manzilini serverda `CORS_ORIGINS`ga qo‘shing
- Android ilova: jonli saytni ochadi, shuning uchun sayt yangilansa APK’ni qayta yig‘ish shart emas. Gradle 9.3+ va Android SDK 36 bilan `gradle :app:assembleRelease -PsiteUrl=https://gis.example.uz/`; imzo kaliti `FVV_KEYSTORE` va `FVV_KEYSTORE_PASSWORD` orqali beriladi. Google kirishi telefonning o‘z oynasida ochiladi: o‘sha Google loyihasida paket nomi va imzo SHA-1 bilan **Android** turidagi client ID ham yarating
- API hujjatlari: `http://localhost:8000/docs`
- Konteynerda API va veb-ilova: `scripts/dev-api` bir marta ishlagandan so‘ng uni to‘xtating (Ctrl+C), keyin `scripts/compose --profile gateway up -d --build` → `http://localhost:8080`
- Testlar (PostGIS kerak): `cd services/api && uv run --env-file ../../.env pytest -q`; skriptlar: `python scripts/test_operations.py`

Operator yo‘riqnomasi: [docs/OPERATIONS.md](docs/OPERATIONS.md) · test natijalari: [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md)
