# Flickv4 2.3.4 — subtitle Indonesia (iOS)

Patch siap upload. Basis: tag **2.3.4**. Hanya menyentuh iOS/app + workflow build iOS; Android dan web companion tidak diubah.

## Yang berubah

- Bahasa default subtitle → **Indonesian**; daftar bahasa ditambah `id`.
- Sumber subtitle Indonesia asli: **OpenSubtitles.com** (API key gratis) digabung dengan Wyzie + Vdrk.
- Kalau tidak ada track Indonesia sama sekali → track Inggris diterjemahkan lewat **Cloudflare Worker** (Gemini key ada di Worker, **tidak pernah masuk IPA**).
- Indikator "Menerjemahkan subtitle…" / "Terjemahan gagal" muncul di overlay.
- Workflow iOS build otomatis dari fork Anda, menghasilkan IPA unsigned untuk SideStore. Bundle ID tetap `com.wfrdee.flick`.

## Daftar file di paket ini

| File | Keterangan |
|---|---|
| `src/constants/languages.ts` | Tambah Indonesian + deteksi label |
| `src/hooks/useSubtitleSettings.tsx` | Default `defaultLanguage: 'id'` |
| `src/config/env.ts` | Env OpenSubtitles + proxy URL (tanpa Gemini key) |
| `.env.example` | Contoh env baru |
| `src/services/OpenSubtitlesService.ts` | Provider baru (baru) |
| `src/services/GeminiProxyService.ts` | Client ke Worker (baru) |
| `src/hooks/useTranslationStatus.ts` | Status global untuk UI (baru) |
| `src/hooks/useSubtitles.ts` | Logika gabungan + fallback terjemahan |
| `src/components/player/SubtitleOverlay.tsx` | Indikator status |
| `.github/workflows/build-ios.yml` | Build IPA dari fork + Secrets |
| `worker/index.ts`, `worker/wrangler.toml`, `worker/package.json` | Proxy Gemini Cloudflare Worker |

Semua path di atas relatif terhadap root repo.

---

## LANGKAH 1 — Deploy Cloudflare Worker (proxy Gemini)

**Opsi A — pakai Wrangler (disarankan):**

1. Install **Node.js LTS** di laptop (https://nodejs.org), lalu buka PowerShell di folder `worker`.
2. `npm install`
3. `npx wrangler login` (buka browser, izinkan akun Cloudflare — gratis, tanpa kartu kredit).
4. `npx wrangler secret put GEMINI_API_KEY` → tempel API key Gemini Pro Anda.
5. `npx wrangler deploy`
6. Catat URL hasil deploy, misalnya `https://flick-subtitle-translator.<akun>.workers.dev`. Endpoint yang dipakai app: **`https://flick-subtitle-translator.<akun>.workers.dev/translate`**.

**Opsi B — lewat dashboard (tanpa install Node):**

1. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Worker** → **Hello World**.
2. Paste isi `worker/index.ts` ke editor, deploy.
3. Worker → **Settings** → **Variables & Secrets** → tambah secret `GEMINI_API_KEY` → deploy ulang.
4. Di `wrangler.toml` ada var `GEMINI_MODEL`; kalau lewat dashboard, tambahkan variable `GEMINI_MODEL = gemini-2.5-flash`.

> Worker free plan: 100.000 request/hari. Key Gemini hanya tersimpan di server, jadi tidak bisa diekstrak dari IPA.

---

## LANGKAH 2 — Fork repo & upload file

1. Buka https://github.com/sheeshcake/Flickv4 → **Fork** ke akun Anda.
2. Di fork, buat branch baru dari tag **2.3.4** (GitHub web: **Switch branches/tags** → cari `2.3.4` → **Create branch** dari tag itu), misalnya `id-subs`.
3. Upload semua file dari folder `workspace/Flickv4-idsubs` ke branch tersebut dengan **Add file → Upload files**. Pertahankan struktur folder persis如 daftar di atas (file dengan nama sama akan menimpa).
   - Alternatif: install Git lalu `git clone` fork Anda, salin file dari paket ini ke clone, commit, push.
4. Pastikan `.env` tidak ikut ter-upload (sudah ada di `.gitignore`).

---

## LANGKAH 3 — Isi Secrets / Variables di fork

Di fork: **Settings → Secrets and variables → Actions**.

**Repository secrets** (New repository secret):

| Nama | Isi |
|---|---|
| `TRANSLATION_PROXY_URL` | URL Worker dari Langkah 1, **termasuk `/translate`** |
| `OPENSUBTITLES_API_KEY` | API key gratis dari akun OpenSubtitles.com |
| `TMDB_API_KEY` | TMDB API key (boleh pakai key publik yang ada di workflow lama: `10116fa302c8fe0c2cbc38be17aa65a5`) |
| `WYZIE_API_KEY` *(opsional)* | Kosongkan jika tidak punya; Vdrk + OpenSubtitles tetap jalan |
| `WATCH_PARTY_URL` *(opsional)* | Kosongkan untuk mematikan watch party |

**Repository variables** (tab Variables):

| Nama | Isi |
|---|---|
| `OPENSUBTITLES_USER_AGENT` | `Flickv4 2.3.4` (atau User-Agent yang Anda daftarkan di dashboard OpenSubtitles) |

Kalau `TRANSLATION_PROXY_URL` kosong, fallback terjemahan otomatis mati dengan aman (subtitle asli tetap tampil).

---

## LANGKAH 4 — Build & pasang IPA

1. Fork → tab **Actions** → workflow **Build iOS IPA (Indonesian subtitles)** → **Run workflow** → pilih branch `id-subs` → isi version (mis. `2.3.4-id1`) → **Run workflow**.
2. Tunggu selesai, lalu download artifact `Flick-IDSubs-2.3.4-id1-IPA` (file `.ipa` di dalam zip artifact).
3. Di iPhone: **SideStore → My Apps → +** → pilih IPA → tunggu proses signing & install.
4. Buka Flick → **Settings → Subtitles → Default language → Indonesian**. (Default sudah Indonesian untuk install baru. Kalau Anda pernah pakai versi lama, pengaturan lama tersimpan di AsyncStorage — pilih Indonesian sekali.)
5. Refresh tiap 7 hari seperti biasa di SideStore.

Karena bundle ID tidak berubah (`com.wfrdee.flick`), data/download lama tetap tersimpan saat aplikasi ditimpa.

---

## Uji cepat

- Film yang punya sub Indonesia asli → langsung tampil, tanpa status "Menerjemahkan…".
- Film yang hanya punya sub Inggris → muncul "Menerjemahkan subtitle…", lalu subtitle Indonesia.
- Matikan internet setelah sekali putar → subtitle masih tampil dari cache.
- Cabut `TRANSLATION_PROXY_URL` → muncul "Terjemahan gagal", aplikasi tidak crash, subtitle asli masih bisa dipilih.

## Catatan keamanan

- Tidak ada API key yang di-commit. Gemini key hanya di Worker; OpenSubtitles/Build key hanya di GitHub Secrets dan disuntikkan saat build.
- Teks subtitle diperlakukan sebagai data; prompt Worker punya instruksi anti–prompt-injection.
- Gemini key Pro Anda tetap dikenakan biaya pemakaian sesuai tagihan Google — pantau kuota/budget alert di Google AI Studio.

## Catatan OpenSubtitles

- API key gratis: daftar di https://www.opensubtitles.com → dashboard API.
- Beberapa akun mewajibkan User-Agent terdaftar dengan format `NamaAplikasi vVersi`. Kalau pencarian selalu kosong, coba ganti variable `OPENSUBTITLES_USER_AGENT` ke nilai yang terdaftar, lalu build ulang.
- API ini punya rate limit harian; hanya 3 hasil terbaik yang diambil per film dan sudah di-cache di perangkat.
