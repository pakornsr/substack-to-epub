# Substack to EPUB

เว็บเครื่องมือแปลงบทความสาธารณะบน Substack เป็นไฟล์ EPUB 3.0 สำหรับอ่านออฟไลน์บน Apple Books, Kindle, Kobo หรือ Boox ทำงานบน Cloudflare Pages Functions โดยไม่พึ่ง npm package ภายนอก

## จุดเด่น

- ไม่ใช้ dependencies ภายนอก ตัวสร้างไฟล์ EPUB 3.0 (ZIP STORE, CRC-32, OPF, Nav, XHTML) เขียนด้วย JavaScript มาตรฐานล้วน
- ตัดกล่อง Subscribe, ปุ่มแชร์, สคริปต์ และส่วนที่ไม่จำเป็นออก เหลือหัวข้อ ผู้เขียน เนื้อหา รูปภาพ และลิงก์ จัดหน้าด้วยฟอนต์ Serif สำหรับจอ E-Ink
- ใช้งานได้ทั้งบน Cloudflare Pages (`functions/api/convert.js`) และรันทดสอบในเครื่องผ่าน `server.mjs`

## โครงสร้างโปรเจกต์

```text
substack-to-epub/
├── public/
│   └── index.html              # หน้าเว็บวางลิงก์ Substack และดาวน์โหลดไฟล์ .epub
├── functions/
│   └── api/
│       └── convert.js          # Cloudflare Pages Function (POST /api/convert) และ EPUB 3.0 builder
├── server.mjs                  # Local Node.js server สำหรับทดสอบในเครื่อง (Node 18+)
├── test/
│   └── convert.test.mjs        # Unit tests (node --test)
├── wrangler.toml               # ตั้งค่า Cloudflare Pages
└── package.json
```

## รันบนเครื่อง

ต้องมี Node.js 18+ (ไม่ต้องรัน `npm install`):

```bash
git clone https://github.com/pakornsr/substack-to-epub.git
cd substack-to-epub

# เปิด Local Server ที่ http://127.0.0.1:8788
npm run dev
```

ทดสอบ:

```bash
npm test
```

## Deploy ขึ้น Cloudflare Pages

1. เชื่อมต่อ repository นี้ใน Cloudflare Dashboard > Workers & Pages > Create > Pages
   - Build command: เว้นว่างไว้
   - Build output directory: `public`
   - Cloudflare จะตรวจจับ `functions/api/convert.js` ให้เอง
2. หรือ deploy ผ่าน CLI:
   ```bash
   npx wrangler pages deploy public --project-name=substack-to-epub
   ```

## หมายเหตุ

รองรับเฉพาะบทความสาธารณะเท่านั้น โปรดเคารพลิขสิทธิ์และเงื่อนไขการสมัครสมาชิกของผู้เขียนต้นฉบับ
