---
feature: SAMPLE-001-fx-quote-lock
layer: FSD
---
# FSD: Sample FX Quote Lock

- **FR-01** (ref: BR-01) [NEW_DELTA]: Lock an FX quote with TTL 60s using backend server clock and block lock/approval requests after 16:30 (Asia/Ho_Chi_Minh).
- **AC-01** (ref: BR-01, FR-01) [NEW_DELTA]: Given a locked quote older than 60s or submitted after 16:30, When the Approver confirms execution, Then the API rejects with `FX_QUOTE_EXPIRED`.
- **FR-02** (ref: BR-02) [NEW_DELTA]: Require Maker-Checker approval scoped to the corporate tenant (`organizationId`) and forward approved payment orders to Core Banking safely.
- **AC-02** (ref: BR-02, FR-02) [NEW_DELTA]: Given a Maker attempts to approve their own FX order or Core Banking times out, Then self-approval is rejected and timeouts transition to `SUSPECT`.
