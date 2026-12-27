# راهنمای ساخت و نصب نسخه اندروید (APK) دانانما

برنامه **دانانما** به‌صورت کامل برای اجرای آفلاین در قالب فایل **Android APK** (مبتنی بر Capacitor) پیکربندی شده است. تمام بانک سوالات داخلی، آزمون‌ها، مرور هوشمند لایتنر، نشان‌شده‌ها، یادداشت‌ها و آمار پیشرفت بدون نیاز به اینترنت روی گوشی اجرا می‌شوند.

---

## روش پیشنهادی: ساخت خودکار در GitHub Actions

چون فایل باینری APK نیاز به Java/Android SDK دارد، فایل آماده Workflow در مسیر زیر قرار داده شده است (خارج از `.github/workflows/` تا هنگام ارسال پروژه به GitHub خطای مجوز `workflows` رخ ندهد):

`android-ci/build-android-apk.yml`

### مراحل دریافت APK:
1. کد پروژه را به مخزن GitHub خود ارسال (Push) کنید.
2. داخل همان مخزن در وب‌سایت GitHub، فایل `android-ci/build-android-apk.yml` را باز کرده و محتوای آن را کپی کنید.
3. از منوی **Add file → Create new file**، فایلی با نام `.github/workflows/build-android-apk.yml` بسازید، محتوا را جای‌گذاری (Paste) کرده و **Commit changes** را بزنید.
4. وارد تب **Actions** شوید و Workflow به نام **Build Android APK (DanaNama)** را باز کنید (در صورت نیاز با دکمه **Run workflow** آن را دستی اجرا کنید).
5. پس از پایان ساخت، از بخش **Artifacts** فایل `DanaNama-android-apk` را دانلود و از حالت فشرده خارج کنید تا فایل `DanaNama-android.apk` را دریافت کنید.
6. فایل APK را به گوشی اندروید منتقل کرده و نصب کنید. (اگر اندروید اجازه نصب را خواست، گزینه *Install unknown apps* را برای مرورگر یا مدیریت فایل فعال کنید.)

> با ثبت یک تگ نسخه مثل `v1.0.0`، فایل APK به‌طور خودکار در بخش **Releases** همان مخزن هم منتشر می‌شود.

---

## امضای نسخه انتشار (Release Signing — اختیاری)

به‌طور پیش‌فرض، Workflow یک APK کاملاً قابل نصب از نوع `debug` تولید می‌کند. برای ساخت APK رسمی امضاشده (`release`)، این ۴ مقدار را در **GitHub Settings → Secrets and variables → Actions** ثبت کنید:

- `ANDROID_KEYSTORE_BASE64`: خروجی Base64 فایل keystore شما
- `ANDROID_KEYSTORE_PASSWORD`: رمز فایل keystore
- `ANDROID_KEY_ALIAS`: نام کلید (alias)
- `ANDROID_KEY_PASSWORD`: رمز کلید

---

## تنظیمات اختیاری سرور آنلاین

- داخل فایل APK، تمام قابلیت‌های آموزشی به‌صورت **آفلاین کامل** کار می‌کنند.
- برای فعال‌کردن قابلیت‌های آنلاین (مانند گردآوری سوال جدید از وب یا تحلیل عمیق)، داخل اپلیکیشن به بخش **تنظیمات ← نصب اپلیکیشن و دریافت APK** بروید و نشانی سرور آنلاین دانانما (`https://...`) را وارد کنید.
- همچنین می‌توانید دو متغیر اختیاری زیر را در **GitHub Variables** تعریف کنید:
  - `VITE_API_BASE_URL`: نشانی پیش‌فرض سرور آنلاین
  - `VITE_APK_DOWNLOAD_URL`: لینک مستقیم HTTPS دانلود APK برای نمایش دکمه دانلود مستقیم داخل پنجره نصب برنامه

---

## ساخت محلی با Android Studio (اختیاری)

اگر می‌خواهید روی رایانه شخصی خود APK بسازید:

```bash
npm install
npm run build
npm install --no-save @capacitor/core@7 @capacitor/cli@7 @capacitor/android@7
npx cap add android
npx cap sync android
npx cap open android
```

سپس در Android Studio از منوی `Build → Build Bundle(s) / APK(s) → Build APK(s)` فایل خروجی را دریافت کنید.
