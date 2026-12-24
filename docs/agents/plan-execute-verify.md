# Agent Workflow (Plan → Execute → Verify Loop)

Pattern: **Fable 5.1 วางแผน → Opus 5.5 ลงมือ → Fable 5.1 ตรวจ → ไม่ผ่านวนใหม่ (สูงสุด 5 รอบ)**

> รุ่น ณ 2026-10: Planner/Critic = session หลัก (**Fable 5.1**, `claude-fable-5-1`) · Executor = **Opus 5.5** (`claude-opus-5-5`) — ตอน dispatch ผ่าน Agent tool เลือกได้แค่ tier (`fable` / `opus` / `sonnet` / `haiku`) ใช้ `model: "opus"` เวอร์ชันจริงตามที่ Claude Code resolve ให้ · งานง่ายๆ (lint เฉพาะไฟล์, ย้ายโค้ดตรงๆ) ใช้ `sonnet` (Sonnet 5.5) ได้

## หลักการสำคัญ (ประหยัด token 50–70% ในงานที่วนหลายรอบ)

| หลักการ | ทำอะไร |
|---|---|
| ส่ง delta ไม่ส่ง context เต็ม | รอบ 2+ ส่ง Executor เฉพาะส่วนที่ตก ไม่ใช่งานทั้งชิ้น |
| Critic ตอบ JSON สั้น | ห้ามเรียงความ ใช้ structured output |
| Lock acceptance criteria ตั้งแต่แรก | Planner ออกเกณฑ์วัดได้ ใช้ตลอดทุกรอบ ห้ามเปลี่ยน |
| Prompt caching | cache แผน + criteria + system prompt ของแต่ละ role |
| Early exit 3 ชั้น | หยุดก่อนครบ 5 รอบเมื่อเข้าเงื่อนไข |

## Loop

```
[รอบวางแผน — ครั้งเดียว]
Fable 5.1: สร้างแผน + acceptance criteria (lock ไว้) → cache

[Loop สูงสุด 5 รอบ]
Opus 5.5: ลงมือ (รอบแรก = แผนเต็ม / รอบถัดไป = เฉพาะ failures)
Fable 5.1: ตรวจกับ criteria → JSON {pass, score, passed_ids, failures}
  ┌─ pass = true ───────────→ จบทันที
  ├─ score >= pass_threshold ─→ จบ ("ดีพอ" แม้ไม่ perfect)
  ├─ score ไม่ขยับ 2 รอบติด ──→ จบ คืนผลงานดีสุดที่มี
  ├─ ครบ 5 รอบ ──────────────→ จบ คืนผลงานดีสุด + แจ้งว่าไม่ผ่านครบ
  └─ ไม่ผ่าน ────────────────→ ส่งเฉพาะ failures กลับ Opus 5.5, lock passed_ids (ไม่ตรวจซ้ำ)
```

## Role prompts

**Planner (Fable 5.1 — ครั้งเดียว):** output JSON เท่านั้น `{"plan": [ขั้นตอนย่อยเรียงลำดับ], "acceptance_criteria": [{"id": "AC1", "check": "เกณฑ์วัดได้ ผ่าน/ไม่ผ่านชัดเจน"}], "pass_threshold": 0.85}` — เกณฑ์ต้องวัดได้เป็นข้อเท็จจริง ห้ามคลุมเครือ (❌ "โค้ดควรอ่านง่าย" ✅ "ทุกฟังก์ชันมี docstring") และถูก lock ตลอดทุกรอบ

**Executor (Opus 5.5):** รอบแรกรับแผนเต็ม + criteria ทำให้ครบ; รอบ 2+ รับเฉพาะ `{failed_section}` + `{failures}` — แก้เฉพาะจุดที่ตก ห้ามรื้อส่วนที่ผ่านแล้ว ห้าม regenerate ทั้งชิ้น ส่งเฉพาะ delta

**Critic (Fable 5.1):** ตรวจเทียบเกณฑ์ที่ lock เท่านั้น ห้ามเพิ่มเกณฑ์ใหม่ ข้ามส่วนที่ lock แล้ว output JSON เท่านั้น `{"pass": bool, "score": 0.0-1.0, "passed_ids": [...], "failures": [{"loc", "ac_id", "issue"}]}` — issue สั้นที่สุดพอให้ Executor รู้ว่าแก้อะไร; pass=true → failures=[]

## กฎทอง

1. Planner ล็อกเกณฑ์ที่**วัดได้**ตั้งแต่แรก
2. Executor แก้**เฉพาะจุดที่ตก** ไม่ regenerate ทั้งชิ้น
3. Critic ตอบ **JSON สั้น** ห้ามเรียงความ
4. เปิด **prompt caching** กับส่วนที่คงที่
5. **Early exit** เมื่อผ่าน / score นิ่ง 2 รอบ / ถึง threshold

## ทำคู่ขนานด้วย worktree (ใช้กับ executor หลายตัว)

- `git worktree add -b <branch> ../stock-wt-<x> main` แล้วทำ junction `cmd /c mklink /J "<wt>\node_modules" "<repo>\node_modules"` (path ไทยใช้ได้) + copy `.env.local` → executor แต่ละตัวแก้ได้เฉพาะชุดไฟล์ของตัวเอง (ระบุใน prompt) ห้าม commit · planner เป็นคน commit, bump version, ใส่ What's New, tag, merge
- branch ที่สองให้ `git rebase main` หลัง branch แรก merge แล้วค่อย bump เป็นเลขถัดไป (ไฟล์ release ไม่ชนกัน)
- **ก่อน `git worktree remove --force` ต้องลบ junction ก่อน** ด้วย PowerShell `[IO.Directory]::Delete('<wt>\node_modules')` (ลบเฉพาะลิงก์) — ถ้าปล่อยให้ git ลบแบบ recursive จะตามลิงก์เข้าไปลบ `node_modules` จริง · `cmd /c rmdir` กับ path ไทยจาก Git Bash ใช้ไม่ได้
- ก่อน bump version ให้ `git fetch` แล้วดู version บน `main` ก่อนเสมอ (เคยมี session คู่ขนาน merge เลขสูงกว่าไปแล้ว)
