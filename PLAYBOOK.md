# New-Machine Test Playbook — `ai-sdlc` (`sdd-brain` v5+)

Hướng dẫn kiểm chứng từng bước trên máy mới để chắc chắn 100% tính năng (Dual-MCP, Read-Time Freshness Barrier, 10-Point Gap Engine, Partitioner tiếng Việt, `verify-diff`, Repo Lifecycle, Cold-Path Graphify `--code-only`, và Sleep Cycle) hoạt động đúng.

---

## 1. Cài đặt & Kiểm chứng Tự động (2 phút)

```bash
mkdir -p ~/workspace/banking && cd ~/workspace/banking
git clone https://github.com/vanhieptech/ai-sdlc.git
cd ai-sdlc

# 1. Cài đặt một lệnh (gitignore, .graphifyignore, mcp.json, sync/compile, daemon, test)
./install.sh

# 2. Chạy kiểm chứng End-to-End cho máy mới (kiểm tra env + MCP + daemon + 6 suite + E2E CLI trong mktemp)
./scripts/verify-new-machine.sh
```

**Kết quả kỳ vọng:** `FAIL: 0` (toàn bộ `PASS`, chỉ `WARN` nếu máy chưa cài `codegraph`/`graphify` tùy chọn).

---

## 2. Checklist trên Kiro IDE

1. Bấm `Cmd + Shift + P` → **`Developer: Reload Window`**.
2. Bấm `Cmd + Shift + P` → **`Kiro: Open user MCP config (JSON)`** (`~/.kiro/settings/mcp.json`):
   - Chỉ có **`codegraph`** và **`sdd-brain`** (KHÔNG có `graphify`, `gitnexus`, `serena`).
   - Cả hai server đều có `env.PATH` chứa thư mục chứa `node` và `~/.local/bin`.
3. Kiểm tra **7 tools** của `sdd-brain` đang hiển thị trong Kiro MCP panel:
   - `sdd_get_context`
   - `sdd_check_drift`
   - `sdd_traceability_matrix`
   - `sdd_partition_feature`
   - `sdd_record_lesson`
   - `sdd_save_checkpoint`
   - `sdd_resume_context`
4. **Test `<20ms` Read-Time Freshness Barrier:**
   - Sửa nhẹ một dòng trong `sdd/requirements/SAMPLE-001-fx-quote-lock/brd.md`, lưu file (`Cmd + S`), và gửi prompt ngay trong Kiro:
     ```text
     Gọi sdd-brain:sdd_get_context cho SAMPLE-001 và cho biết freshness.justRefreshed có bằng true không.
     ```
   - **PASS:** `justRefreshed: true` và phản ánh nội dung vừa lưu ngay lập tức.

---

## 3. Các Kịch bản Test End-to-End (Pha 1 → Pha 4)

### Kịch bản A — Pha 1: FSD tiếng Việt thô → Cắt lát `<50ms` & Đóng Gap
1. Tạo file `sdd/requirements/DEMO-001-fx-raw/fsd-raw.md`:
   ```markdown
   # Yêu cầu: Khóa tỷ giá ngoại tệ
   Khách hàng doanh nghiệp khóa tỷ giá ngoại tệ tối đa 60s. Quá 16:30 chặn phê duyệt.
   ```
2. Test cắt lát 0-token ở Terminal:
   ```bash
   node tools/sdd-brain/cli.mjs partition DEMO-001
   ```
   **PASS:** Trả về `matchedBusinessDomains: ["fx-payments"]` trong vài mili-giây.
3. Gọi trong Kiro IDE:
   ```text
   Chạy @sdd-gap-closer.md cho DEMO-001
   ```
   **PASS:** Kiro gọi `sdd_partition_feature` trước khi đọc code, sinh `fsd.md` chuẩn `FR-xx`/`AC-xx` và `gap-clarification.md` với bảng câu hỏi Option 1 / Option 2.
4. *(Nhớ xóa thư mục `sdd/requirements/DEMO-001-fx-raw/` sau khi test xong nếu không muốn giữ trong repo.)*

### Kịch bản B — Pha 2: Pre-Code Readiness & Zero-Slop LLD Gate (Chặn & Cho qua)
1. **Case PASS (feature mẫu sạch):**
   ```bash
   node tools/sdd-brain/cli.mjs gate SAMPLE-001-fx-quote-lock
   node tools/sdd-brain/cli.mjs lint-lld sdd/design/SAMPLE-001-fx-quote-lock/lld.md --fsd sdd/requirements/SAMPLE-001-fx-quote-lock/fsd.md
   ```
   **PASS:** Exit `0`, `BRD->FSD:100% | FSD->LLD:100% | LLD:~<N>t | Blockers:0 | Highs:0 | Warns:0`.
2. **Case BLOCKED (LLD chưa đủ / còn TBD / phình token / lặp nội bộ):**
   ```text
   Chạy @sdd-generate-lld.md cho DEMO-001
   ```
   **PASS:** Dừng lại ở Step 0 nếu `DEMO-001` còn `[AMBIGUOUS]` / `UNCOVERED_BR` / `NUMERIC_CONFLICT`; khi sạch, khóa Decision Lock (Pha 1 ~20 dòng) trước khi sinh `lld.md` (hoặc `lld-index.md` + `lld-<slice>.md`) và ép qua linter 0-token.

### Kịch bản C — Pha 3: Governed Codegen & `verify-diff`
Trong Kiro IDE:
```text
Chạy @sdd-implement-task.md cho SAMPLE-001 task TASK-01
```
**PASS:** Skill bắt buộc qua:
1. `cli.mjs gate SAMPLE-001`
2. Đọc `<repo>.dna.md` + `shared-primitives.md` + bảng **Search-Before-Write**
3. Check Blast Radius (`upstream_callers >= 2` -> characterization test / Open-Closed)
4. Lock call sequence khớp `lld.md`
5. Chạy `node tools/sdd-brain/cli.mjs verify-diff SAMPLE-001` (bắt `REUSE_ONLY`, `double`/`float` tiền tệ, PII log, `localStorage` JWT, sibling `mfe-*` import, thiếu unit test).

### Kịch bản D — Pha 4: Vòng đời Multi-Repo (`add-repo` / `remove-repo` / Warm Restore)
```bash
# 1. Thêm repo thật (hoặc local bare repo) & gắn vào .code-workspace
node tools/sdd-brain/cli.mjs add-repo <git-url> --workspace fx-domain

# 2. Mở workspace trong Kiro IDE
code workspaces/fx-domain.code-workspace   # hoặc mở file trực tiếp trong Kiro

# 3. Kiểm tra bảo vệ khi còn code chưa commit (phải báo ABORTED)
node tools/sdd-brain/cli.mjs remove-repo <repo-name>

# 4. Tạm tháo sạch vào ../.detached/ (archive Blueprint & DNA, gỡ khỏi .code-workspace)
node tools/sdd-brain/cli.mjs remove-repo <repo-name>

# 5. Phục hồi tức thì 0 giây (không cần nhớ Git URL)
node tools/sdd-brain/cli.mjs add-repo <repo-name> --workspace fx-domain

# 6. Xóa hẳn khỏi ổ cứng
node tools/sdd-brain/cli.mjs remove-repo <repo-name> --delete
```

### Kịch bản E — Cold Path Graphify (`--code-only`, 0 LLM, 0 Cloud Key)
```bash
./scripts/cold-path.sh
```
**PASS:** Tự gỡ `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` / `GOOGLE_API_KEY`, xuất `../graphify-out/graph.json`, `GRAPH_REPORT.md`, và `graph.html`.

### Kịch bản F — Bộ nhớ tự học (Zero Cache Churn) & T6 Eval
1. Trong Kiro chat, dạy một rule nghiệp vụ mới:
   ```text
   Ghi nhớ luật: lệnh FX vượt hạn mức cấp 1 phải chuyển PENDING_LEVEL_2 trước khi duyệt.
   ```
   **PASS:** Kiro gọi `sdd-brain:sdd_record_lesson` (append vào `.kiro/memory/episodes.jsonl`) và KHÔNG sửa `.kiro/steering/`.
2. Chạy bộ 5 bài test hành vi AI theo `@run-ai-eval.md` (mục tiêu: **5/5 PASS**).
3. Cuối tuần chạy `@consolidate-memory.md` để gom bài học về steering và kiểm tra lại token budget bằng `node tools/sdd-brain/cli.mjs test`.

### Kịch bản G — Cross-Chat Continuity (Mở chat mới, 0 Re-Ingest)
```bash
# Lưu checkpoint thủ công (hoặc tự động ở cuối mỗi workflow v6)
node tools/sdd-brain/cli.mjs checkpoint SAMPLE-001 --phase LLD_READY --next "Run TASK-01"

# Kiểm tra Resume Packet (<= 800 tokens)
node tools/sdd-brain/cli.mjs resume SAMPLE-001
```
Trong chat mới trên Kiro / Cursor, chỉ gõ 1 dòng: `Gọi sdd_resume_context cho <FEATURE_ID> và tiếp tục bước tiếp theo.`

---

## 4. Xử lý sự cố thường gặp (Troubleshooting)

| Triệu chứng | Nguyên nhân thường gặp | Cách xử lý |
| :--- | :--- | :--- |
| Kiro IDE báo không tìm thấy `node` / `codegraph` | Mở Kiro từ Dock/Spotlight không nạp NVM trong `~/.zshrc` | Chạy lại `./install.sh` để ghi `command` tuyệt đối + `env.PATH` vào `~/.kiro/settings/mcp.json`, sau đó Reload Window |
| Daemon macOS chưa chạy hoặc báo lỗi | `launchd` chưa load hoặc lỗi đường dẫn | Xem log: `tail -n 50 .kiro/memory/daemon.err.log`; kiểm tra: `launchctl print gui/$(id -u)/com.vanhieptech.sdd-brain.daemon` |
| Daemon Linux chưa chạy | `systemd --user` chưa enable | Kiểm tra: `systemctl --user status sdd-brain.service` và `journalctl --user -u sdd-brain.service -n 50` |
| `git status` trên repo ngân hàng hiện `.codegraph/` | `core.excludesfile` bị ghi đè | Chạy `git config --global core.excludesfile` và chạy lại `./install.sh` |
| Muốn gỡ cài đặt sạch | Chuyển máy / reset cấu hình | Chạy `./install.sh --uninstall` (chỉ gỡ daemon & `sdd-brain`, giữ nguyên các MCP server khác) |
