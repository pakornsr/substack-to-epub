# Substack to EPUB

เว็บเครื่องมือขนาดเล็กสำหรับแปลงบทความสาธารณะบน **Substack** ให้เป็นไฟล์ **EPUB 3.0** เพื่อเปิดอ่านแบบออฟไลน์บน Apple Books, Kindle, Kobo หรือ Boox ได้อย่างสบายตา — ทำงานแบบ Zero-Dependency บน **Cloudflare Pages Functions**

**Live Demo:** https://substack-to-epub.pages.dev

---

## จุดเด่น

- **Zero Dependencies**: เขียนตัวสร้างไฟล์ EPUB 3.0 (ZIP STORE + CRC-32 + OPF + Nav + XHTML) ด้วย JavaScript มาตรฐานล้วน ไม่ต้องติดตั้ง npm package ใดๆ
- **ทำความสะอาดเนื้อหาอัตโนมัติ**: ตัดกล่อง Subscribe, ปุ่มแชร์, สคริปต์ และโครงสร้างส่วนเกินออก เหลือเฉพาะหัวข้อ ผู้เขียน เนื้อหา รูปภาพ และลิงก์ พร้อมจัดหน้าสไตล์ Serif ที่อ่านง่ายบนจอ E-Ink
- **Deploy บน Cloudflare Pages ได้ในคำสั่งเดียว**: รองรับ `functions/api/convert.js` บน Cloudflare Pages Functions และมี Local Dev Server (`server.mjs`) สำหรับทดสอบบนเครื่องได้ทันที

---

## โครงสร้างโปรเจ็ค

```text
substack-to-epub/
├── public/
│   └── index.html              # หน้าเว็บสำหรับวางลิงก์ Substack และดาวน์โหลดไฟล์ .epub
├── functions/
│   └── api/
│       └── convert.js          # Cloudflare Pages Function (POST /api/convert) + EPUB 3.0 builder
├── server.mjs                  # Local Node.js server สำหรับรันบนเครื่อง (Node 18+)
├── test/
│   └── convert.test.mjs        # Unit tests (node --test)
├── wrangler.toml               # การตั้งค่า Cloudflare Pages
└── package.json
```

---

## วิธีรันบนเครื่อง (ไม่ต้อง `npm install`)

ต้องมี **Node.js 18+** ขึ้นไป:

```bash
git clone https://github.com/pakornsr/substack-to-epub.git
cd substack-to-epub

# รัน Local Server (http://127.0.0.1:8788)
npm run dev
```

### รันการทดสอบ

```bash
npm test
```

---

## การ Deploy ขึ้น Cloudflare Pages

1. เชื่อมต่อ repository นี้ใน **Cloudflare Dashboard → Workers & Pages → Create → Pages**
   - **Build command:** *(เว้นว่างไว้)*
   - **Build output directory:** `public`
   - Cloudflare จะตรวจจับ `functions/api/convert.js` ให้โดยอัตโนมัติ
2. หรือ Deploy ผ่าน CLI:
   ```bash
   npx wrangler pages deploy public --project-name=substack-to-epub
   ```

---

## หมายเหตุการใช้งาน

รองรับเฉพาะบทความสาธารณะ (**Public posts only**) กรุณาเคารพลิขสิทธิ์และเงื่อนไขการสมัครสมาชิกของผู้เขียนต้นฉบับ
