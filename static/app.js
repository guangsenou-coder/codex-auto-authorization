"use strict";
(() => {
  const $ = (id) => document.getElementById(id), M = window.WorkspaceModel;
  let state = null, csrf = "", connected = false, busy = false, page = 1, lastLog = 0;
  let rowsSignature = "", formatsSignature = "", toastTimer = 0, pollTimer = 0, refreshing = null;
  let detailId = "", verifyId = "", editId = "", importMode = "paste", inputRevision = 0, previewRevision = -1, previewData = null;
  let heroKind = "import", confirmResolve = null, logInitial = true, stopRequested = false, lastQueueKind = "oauth";
  let pendingRoundExport = null, manualWorkerValue = "3";
  // A page reload starts in auto mode. Never inherit an old queue's worker count.
  $("worker-mode").value = "auto";
  const workerMode = () => $("worker-mode").value === "manual" ? "manual" : "auto";
  function requestedWorkers() {
    if (workerMode() === "auto") return "auto";
    const number = Number(manualWorkerValue);
    if (!Number.isInteger(number) || number < 1 || number > M.MAX_WORKERS) throw new Error("同时处理数量请填 1–20 的整数。");
    return number;
  }
  function concurrencyLabel(count) {
    const automatic = workerMode() === "auto", requested = automatic ? "auto" : Number(manualWorkerValue);
    return `${automatic ? "自动" : "手动"} ${M.effectiveWorkers(count, requested)} 路`;
  }
  const selected = new Set(), tabFilters = ["all", "exportable", "verify", "recoverable", "issues"];
  const make = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
  const text = (id, value) => { if ($(id).textContent !== String(value)) $(id).textContent = value; };
  const ready = () => connected && !!state && !busy;
  const account = (id) => state?.accounts.find((a) => a.id === id);
  const active = (a) => a.status === "running" || (!!state?.running && (state.active_ids || []).includes(a.id));
  const webQueue = () => state?.web_queue || {};
  const isWebQueue = () => !!webQueue().running || (!state?.running && (lastQueueKind === "web" || (!state?.task_total && webQueue().task_total > 0)));
  const queue = () => isWebQueue() ? webQueue() : state || {};
  const anyRunning = () => !!state?.running || !!webQueue().running;
  const stopping = () => anyRunning() && (!!queue().stopping || stopRequested);
  const unresolved = (a) => M.backgroundEligible(a);
  const processingScope = () => selected.size ? (state?.accounts || []).filter((a) => selected.has(a.id)) : state?.accounts || [];
  const processingRows = () => processingScope().filter(unresolved);
  const websiteResult = (id) => state?.web_checks?.[id];
  const websiteBlocked = (a) => !(a.has_mail_code === true || a.has_mail_code === 1) && websiteResult(a.id)?.status === "email_otp_required";
  const websiteScope = () => selected.size ? processingScope().filter((a) => a.status !== "running") : processingScope().filter((a) => a.status !== "success" && a.status !== "running" && a.error_code !== "account_deactivated");
  const websiteRows = () => websiteScope().filter((a) => !websiteBlocked(a));
  const canOpenWebsite = (id) => ready() && (!anyRunning() || (websiteResult(id)?.window_open === true && !state?.running));
  const webOpenTitle = (id) => !ready() ? "正在连接，请稍等" : anyRunning() && !websiteResult(id)?.window_open ? "其他任务正在运行，请等待完成或主动停止后再继续此账号" : "打开此账号的官方 ChatGPT 登录窗口；完成官网验证后自动核对身份";
  function queueCounts() {
    const currentActive = Number.isInteger(queue().active_count) ? queue().active_count : (queue().active_ids || []).length;
    const unfinished = Math.max(0, (queue().task_total || 0) - (queue().task_finished || 0));
    return {active: currentActive, waiting: Number.isInteger(queue().waiting_count) ? queue().waiting_count : Math.max(0, unfinished - currentActive)};
  }
  function planBreakdown(rows) {
    const counts = new Map();
    for (const a of rows) { const label = M.plan(a); counts.set(label, (counts.get(label) || 0) + 1); }
    return [...counts].map(([label, count]) => `${label} ${count} 个`).join(" · ") || "暂无账号";
  }
  const on = (id, event, fn) => $(id).addEventListener(event, (e) => { try { Promise.resolve(fn(e)).catch((error) => notice(error.message || "操作没有完成，请重试。", true)); } catch (error) { notice(error.message || "操作没有完成，请重试。", true); } });
  const button = (label, fn, cls = "", disabled = false) => { const node = make("button", label, cls); node.type = "button"; node.disabled = disabled; node.addEventListener("click", () => { Promise.resolve(fn()).catch((e) => notice(e.message || "操作未完成", true)); }); return node; };
  function notice(message, error = false) {
    clearTimeout(toastTimer); text("notice-text", message); $("notice").className = error ? "toast error" : "toast"; $("notice").hidden = !message;
    if (message && !error) toastTimer = setTimeout(() => { $("notice").hidden = true; }, 6500);
  }
  async function request(path, body) {
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 20000);
    try {
      const options = { credentials: "same-origin", cache: "no-store", signal: controller.signal, headers: { Accept: "application/json" } };
      if (body !== undefined) {
        if (!csrf) throw new Error("正在重新连接，请稍后再试。");
        options.method = "POST"; options.headers["X-CSRF-Token"] = csrf;
        if (body instanceof FormData) options.body = body;
        else { options.headers["Content-Type"] = "application/json"; options.body = JSON.stringify(body); }
      }
      const response = await fetch(path, options);
      if (response.status === 403 || response.status === 401) throw new Error("本机会话需要更新，请刷新工作台后再试。");
      if (!(response.headers.get("Content-Type") || "").includes("application/json")) throw new Error("服务返回了非预期内容，请检查本机工具是否正常运行。");
      const data = await response.json();
      if (!response.ok || data.ok !== true) throw new Error(data.error || `操作未完成（HTTP ${response.status}）`);
      return data;
    } catch (error) {
      if (error.name === "AbortError") throw new Error("等候响应超时，账号数据已保留，请稍后重试。");
      if (error instanceof TypeError) throw new Error("暂时连接不上本机服务，请双击“启动工作台.cmd”。");
      throw error;
    } finally { clearTimeout(timer); }
  }
  function filtered() {
    if (!state) return [];
    const query = $("search").value.trim().toLowerCase(), filter = $("filter").value;
    const pred = tabFilters.includes(filter) ? (a) => M.tabMatch(a, filter) : (a) => M.matches(a, filter);
    const rows = state.accounts.filter((a) => pred(a) && String(a.email).toLowerCase().includes(query));
    const sort = $("sort").value;
    if (sort === "email") rows.sort((a,b) => a.email.localeCompare(b.email));
    if (sort === "updated") rows.sort((a,b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    if (sort === "attention") { const rank = (a) => active(a) ? 0 : M.recoverable(a) ? 1 : M.needsVerification(a) ? 2 : M.exportable(a) ? 3 : 4; rows.sort((a,b) => rank(a)-rank(b)); }
    return rows;
  }
  const scoped = () => !state ? [] : selected.size ? state.accounts.filter((a) => selected.has(a.id)) : filtered();
  function pageRows() { const rows = filtered(), size = Number($("page-size").value) || 20; page = Math.min(Math.max(1, page), Math.max(1, Math.ceil(rows.length / size))); return rows.slice((page-1)*size,page*size); }
  function exportRows() { const scope = $("export-scope-select").value; return (scope === "selected" ? state?.accounts.filter((a) => selected.has(a.id)) || [] : scope === "filtered" ? filtered() : state?.accounts || []).filter(M.exportable); }
  function setFilter(filter) { $("filter").value = filter; page = 1; renderRows(true); renderControls(); $("accounts-section").scrollIntoView({behavior: "smooth", block: "nearest"}); }
  function refreshFilterUI() { for (const filter of tabFilters) { const is = $("filter").value === filter; $("tab-"+filter).classList.toggle("active", is); $("tab-"+filter).setAttribute("aria-pressed", String(is)); } }
  function renderRows(force = false) {
    const rows = pageRows(), signature = JSON.stringify([rows, page, $("filter").value, $("search").value, $("sort").value, busy, connected, state?.running, stopping(), state?.web_checks, state?.web_queue]);
    if (!force && rowsSignature === signature) { renderControls(); return; }
    rowsSignature = signature;
    const fragment = document.createDocumentFragment();
    for (const a of rows) {
      const row = make("tr"); row.classList.toggle("is-selected", selected.has(a.id)); row.setAttribute("data-account-id", a.id); row.setAttribute("data-updated-at", a.updated_at || ""); row.setAttribute("data-status", a.status || ""); row.setAttribute("data-error-code", a.error_code || ""); row.setAttribute("data-has-mail-code", String(a.has_mail_code === true)); row.setAttribute("data-blocked-email", String(M.blockedEmail(a))); row.setAttribute("data-verification-history", String(!!M.verificationHistory(a)));
      const checkCell = make("td"), check = make("input"); check.type = "checkbox"; check.checked = selected.has(a.id); check.setAttribute("aria-label", `选择 ${a.email}`);
      check.addEventListener("change", () => { check.checked ? selected.add(a.id) : selected.delete(a.id); row.classList.toggle("is-selected", check.checked); renderControls(); }); checkCell.append(check); row.append(checkCell);
      const email = make("td", undefined, "email-cell"); email.append(button(a.email, () => openDetail(a.id), "email-label")); email.append(make("div", (a.has_totp ? "已提供验证器密钥" : "未提供验证器密钥") + (a.has_mail_code ? " · 已配置自动邮箱收码" : ""), "account-meta")); row.append(email);
      const status = make("td"), badge = make("span", M.label(a), "badge " + (M.challengeCode(a) ? "needs_manual" : ["success","failed","needs_manual","running","pending","cancelled"].includes(a.status) ? a.status : "")); status.append(badge);
      badge.title = a.status === "success" ? "Codex 已授权；此状态与下方网页版登录结果分开记录" : "Codex 授权结果";
      const web = websiteResult(a.id), webInfo = M.webResult(web, a.email);
      const webLine = make("div", webInfo.label, "web-result " + webInfo.kind);
      webLine.title = web?.message || "尚未检查网页版";
      status.append(webLine);
      if (web?.stage && web.message) status.append(make("div", web.message, "account-meta"));
      row.append(status);
      const planCell = make("td", M.plan(a), "plan-label");
      const rawPlan = Array.isArray(a.plan_raw) ? a.plan_raw.join(" / ") : "";
      planCell.title = rawPlan ? `授权返回标签：${rawPlan}` : M.plan(a);
      if (a.plan_group === "Business") planCell.append(make("div", "团队 / 组织套餐", "account-meta"));
      row.append(planCell);
      const reason = M.remedy(a), cell = make("td"); cell.setAttribute("data-reason-title", reason.title); cell.title = reason.title + "\n" + reason.text; cell.append(make("div", a.status === "running" ? a.stage || reason.title : M.blockedEmail(a) || M.verificationHistory(a) ? reason.text : M.webContext(a, web) || reason.text, a.status === "running" ? "row-stage" : "row-reason")); row.append(cell);
      const actionCell = make("td"), actions = make("div", undefined, "row-actions");
      // A manual-verification row remains actionable while a background batch is
      // running. Clicking it opens the guide; the guide can stop the batch and
      // then launch this one account's visible official window.
      actions.append(button(reason.action, () => perform(a.id, reason.kind), reason.kind === "verify" ? "secondary" : "quiet", !ready() || (anyRunning() && ["run","edit"].includes(reason.kind))));
      if (M.webContinuable(web)) {
        const continueWeb = button(web?.window_open ? "查看登录窗口" : "继续网页登录", () => openWebsiteWindow(a.id), "secondary web-continue-button", !canOpenWebsite(a.id));
        continueWeb.title = webOpenTitle(a.id); continueWeb.setAttribute("aria-label", `${web?.window_open ? "查看登录窗口" : "继续网页登录"} ${a.email}`); actions.append(continueWeb);
      }
      const more = button("⋯", () => openDetail(a.id), "icon-button"); more.setAttribute("aria-label", `查看 ${a.email} 详情`); actions.append(more); actionCell.append(actions); row.append(actionCell); fragment.append(row);
    }
    $("accounts-body").replaceChildren(fragment);
    const count = filtered().length, size = Number($("page-size").value) || 20, pages = Math.max(1,Math.ceil(count/size));
    text("page-range", count ? `共 ${count} 个 · ${((page-1)*size)+1}–${Math.min(page*size,count)}` : "共 0 个"); text("page-number", `${page} / ${pages}`); text("list-count", count);
    $("prev-page").disabled = page <= 1; $("next-page").disabled = page >= pages;
    $("empty-state").hidden = count > 0;
    text("empty-title", state?.accounts.length ? "没有找到符合条件的账号" : "先导入第一批账号");
    text("empty-description", state?.accounts.length ? "试试清空搜索，或换成“全部”查看。已有账号不会丢失。" : "粘贴账号或选择文件，确认预览后再开始。");
    text("empty-action", state?.accounts.length ? "重置筛选" : "导入账号"); refreshFilterUI(); renderControls();
  }
  function renderControls() {
    const ok = ready(), running = anyRunning(), isStopping = stopping(), scope = scoped(), runnable = processingRows(), webRows = websiteRows();
    $("open-import").disabled = !ok || running;
    $("run-btn").disabled = !ok || running || !runnable.length;
    $("run-btn").title = selected.size ? `仅处理勾选账号中的 ${runnable.length} 个可继续项；已知邮箱验证且未配置收码的项跳过。` : `处理全池 ${runnable.length} 个可继续项，不随列表筛选变化；可勾选账号缩小范围。`;
    text("run-btn", isStopping ? "停止中，等待当前操作退出…" : running ? "正在处理，请稍等…" : `一键处理账号 · ${runnable.length} 个 · ${concurrencyLabel(runnable.length)} · ${selected.size ? "所选" : "全池"}`);
    $("web-check-btn").disabled = !ok || running || !webRows.length;
    text("web-check-btn", `邮箱账号登录网页版检查 · ${webRows.length} 个 · ${concurrencyLabel(webRows.length)}`);
    text("web-check-scope", (selected.size ? `网页检查范围：所选中可检查 ${webRows.length} 个（可复核 Codex 成功或停用记录）` : `网页检查范围：全池未完成中可检查 ${webRows.length} 个`) + `；${websiteScope().filter(websiteBlocked).length} 个网页已确认需邮箱且未配置收码，已略过；需手动完成。`);
    text("runnable-count", running ? `本轮 ${queue().task_total || 0} 个` : `${runnable.length} 个`);
    const emailBlocked = processingScope().filter(M.blockedEmail).length;
    text("run-scope", running ? (webQueue().running ? "范围：网页登录检查队列" : "范围：已启动的本轮队列") : `${selected.size ? `范围：所选 ${selected.size} 个` : "范围：全池未完成（不随列表筛选变化）"} · 可处理 ${runnable.length} 个${emailBlocked ? ` · ${emailBlocked} 个缺邮箱收码，已跳过；请点行内“手动邮箱验证”` : ""}`);
    $("stop-btn").hidden = !running; $("stop-btn").disabled = !ok || !running || isStopping;
    text("stop-btn", isStopping ? "已请求停止，正在退出…" : "停止本轮任务");
    const automatic = workerMode() === "auto", nextWorkers = M.effectiveWorkers(runnable.length, automatic ? "auto" : Number(manualWorkerValue));
    $("worker-mode").disabled = !ok || running;
    $("workers").disabled = !ok || running || automatic;
    $("workers").value = running && Number.isInteger(queue().workers) ? String(queue().workers) : automatic ? String(nextWorkers) : manualWorkerValue;
    $("worker-presets").hidden = automatic;
    for (const number of [1,3,5,8,20]) { const selectedPreset = !automatic && Number(manualWorkerValue) === number; $("workers-" + number).disabled = !ok || running; $("workers-" + number).classList.toggle("active", selectedPreset); $("workers-" + number).setAttribute("aria-pressed", String(selectedPreset)); }
    const counts = queueCounts();
    text("workers-configured", running ? queue().workers : nextWorkers); text("workers-active", running ? counts.active : 0); text("workers-waiting", running ? counts.waiting : 0);
    text("workers-hint", isStopping ? "停止中，不会启动新的账号；等运行数归零后即可设置下一轮并发。" : running ? `本轮按 ${queue().workers} 路运行（${queue().worker_mode === "auto" ? "自动" : "手动"}），最多 20 路。运行结束后按所选模式计算下一轮，不沿用旧任务数量。` : automatic ? `自动按本次实际账号数分配，默认最多 5 路稳定并发（防多开挤兑）。账号处理：${runnable.length} 个 / ${nextWorkers} 路；网页检查：${webRows.length} 个 / ${M.effectiveWorkers(webRows.length)} 路。剩余账号自动排队，不需要手选。` : `手动填写 1–20；本次最多 ${manualWorkerValue || "—"} 路，不足时按实际账号数运行。切换“自动”可按每批数量分配。`);
    $("stopping-note").hidden = !isStopping;
    $("selection-bar").hidden = !selected.size; text("selection-count", `已选 ${selected.size} 个`);
    const shown = pageRows(), checked = shown.filter((a) => selected.has(a.id)).length, visibleIds = new Set(filtered().map((a) => a.id));
    const outside = [...selected].filter((id) => !visibleIds.has(id)).length;
    text("selection-outside", outside ? `包含当前筛选外 ${outside} 个；操作仍按全部所选处理。` : "跨页选择会保留");
    $("select-all").checked = !!shown.length && checked === shown.length; $("select-all").indeterminate = checked > 0 && checked < shown.length; $("select-all").disabled = !shown.length;
    $("delete-btn").disabled = !ok || running || !selected.size; $("failure-export-btn").disabled = !ok || !scope.some((a) => ["failed","needs_manual","cancelled"].includes(a.status));
    $("clear-search").hidden = !$("search").value; $("select-filtered").disabled = !filtered().length; $("select-filtered-more").disabled = !filtered().length;
    const exports = exportRows(), format = state?.formats.find((f) => f.id === $("export-format").value);
    text("export-count", exports.length); $("download-btn").disabled = !ok || !exports.length || !format;
    $("copy-btn").disabled = !ok || !exports.length || !format?.can_copy;
    text("download-btn", format?.id === "cpa_zip" ? `下载 ${exports.length} 份认证文件（ZIP）` : `下载 ${exports.length} 个合格账号的 JSON`);
    text("copy-btn", format?.can_copy === false ? "此格式请下载 ZIP" : "复制 JSON");
    text("export-format-hint", format?.id === "cpa_zip" ? "下载后先解压，每个账号一份 JSON，再导入 CPA。" : format?.id === "sub2api" ? "使用 sub2api 的“数据导入”，不是单个 Token 输入框。" : "到 Cockpit 的账号 JSON 导入窗口，粘贴或选择下载文件。");
    text("plus-count", `本机可导出：${planBreakdown((state?.accounts || []).filter(M.exportable))}。Business ProLite 与明确 Free/试用账号不导出，记录仍保留。`); $("export-empty").hidden = !state || exports.length > 0;
    const taskCount = previewData ? new Set((previewData.rows || []).map(r => String(r.email || "").toLowerCase())).size : 0;
    const validPreview = previewData && previewRevision === inputRevision && taskCount > 0;
    $("preview-btn").disabled = !ok || running || !(importMode === "paste" ? $("import-text").value.trim() : $("import-file").files?.length);
    $("import-only-btn").disabled = !ok || running || !validPreview; $("import-start-btn").disabled = !ok || running || !validPreview;
    text("import-start-btn", validPreview ? `全部重新导入并开始（共 ${taskCount} 个 · ${concurrencyLabel(taskCount)}）` : "导入并开始");
    text("import-workers-hint", validPreview ? `本次 ${taskCount} 个账号全部重新授权（含列表中已有同邮箱），${concurrencyLabel(taskCount)}。` : "本次识别出的全部账号都会重新授权，默认自动 5 路。");
    for (const id of ["import-text","import-file","clear-input","import-tab-paste","import-tab-file"]) $(id).disabled = busy;
    $("save-edit").disabled = !ok || running || (!$("edit-password").value && !$("edit-totp").value.trim());
    $("hero-action").disabled = !ok || (running && heroKind !== "verify-live");
    updateVerify(); updateDetail();
  }
  function renderOverview() {
    const rows = state.accounts, paid = rows.filter(M.exportable), manual = rows.filter((a) => M.tabMatch(a, "verify")), todo = rows.filter((a) => M.tabMatch(a, "recoverable")), issues = rows.filter((a) => M.tabMatch(a, "issues"));
    // Keep the two processing controls in a stable place. Moving Export above
    // them after one successful account hid website continuation below the fold.
    document.querySelector('.side-panel').classList.toggle('export-first', false);
    document.querySelector('.overview').classList.toggle('has-accounts', rows.length > 0);
    for (const f of tabFilters) $("tab-"+f).setAttribute("data-count", rows.filter(a=>M.tabMatch(a,f)).length);
    text("count-total", rows.length); text("count-ready", paid.length); text("count-verify", manual.length); text("count-issues", issues.length);
    text("all-note", `Codex 授权成功 ${rows.filter((a) => a.status === "success").length} 个 · 结果保留`);
    text("ready-note", planBreakdown(paid));
    const issDeact = issues.filter((a)=>a.error_code==="account_deactivated").length, issSucc = issues.filter((a)=>a.status==="success").length; text("issues-note", `${issDeact} 个停用 · ${issSucc} 个已登录非Plus · ${issues.length-issDeact-issSucc} 个其他`);
    if (stopping()) {
      heroKind = "stopping";
      const counts = queueCounts();
      text("hero-title", `正在停止，仍有 ${counts.active} 个操作退出中`);
      text("hero-description", "排队账号不再启动。这里只在运行操作真正退出后恢复开始按钮，不会把停止进度伪装成登录成功。");
      text("hero-action", "等待当前操作退出…");
    } else if (webQueue().running) {
      heroKind = "web-running";
      const visible = webQueue().mode === "visible";
      text("hero-title", visible ? "官方网页登录窗口已打开" : "正在后台登录 ChatGPT 网页检查"); text("hero-description", visible ? "请在对应账号窗口完成官网要求的验证。程序会继续检查，只有核对网页会话邮箱一致后才显示可登录；不会改动 Codex 导出。" : "会单独记录网页可登录、邮箱验证码、官网停用或尚未确认；不会把超时当停用。"); text("hero-action", visible ? "等待官网验证…" : "网页检查中…");
    } else if (state.running) {
      heroKind = state.mode === "visible" ? "verify-live" : "running";
      text("hero-title", state.mode === "visible" ? "官方验证窗口已打开" : "正在自动处理账号");
      text("hero-description", state.mode === "visible" ? "在官方窗口完成当前验证，这里的结果会自动更新。" : "你可以继续查看已有结果。页面异常会先自动复核，不必反复点开始。");
      text("hero-action", state.mode === "visible" ? "查看验证进度" : "后台处理中…");
    } else if (todo.length) {
      heroKind = "run"; text("hero-title", `${todo.length} 个账号已准备好，可以开始`); text("hero-description", "一键处理未成功账号；已中断的可继续。需要邮箱验证或其他无法完成授权的，可用网页版检查确认。"); text("hero-action", "查看待处理账号");
    } else if (manual.length) {
      heroKind = "verify"; text("hero-title", `${manual.length} 个账号，还差你确认一步`); text("hero-description", `${paid.length} 个已符合导出规则。剩下的验证按账号处理，不会全部重新登录。`); text("hero-action", "处理下一个验证");
    } else if (paid.length) {
      heroKind = "export"; text("hero-title", `${paid.length} 个账号，已经可以导出`); text("hero-description", "右侧选好目标软件，直接下载或复制。存在问题的账号会单独保留，不影响已成功结果。"); text("hero-action", "去导出账号");
    } else if (rows.length) {
      heroKind = "issues"; text("hero-title", "先把账号问题分开处理"); text("hero-description", "密码或验证器密钥有误可以直接修正；已停用账号单独显示，不会浪费时间反复登录。"); text("hero-action", "查看需要处理的问题");
    } else {
      heroKind = "import"; text("hero-title", "把账号导进来，剩下的交给队列"); text("hero-description", "先预览、再开始。所有登录结果都留在这台电脑，不需要逐个复制授权链接。"); text("hero-action", "导入第一批账号");
    }
    text("queue-state", stopping() ? "停止中" : queue().preparing ? "准备中" : webQueue().running ? (webQueue().mode === "visible" ? "等待官网验证" : "网页检查中") : state.running ? (state.mode === "visible" ? "等你验证" : "运行中") : "空闲");
    const taskIds = new Set(queue().task_ids || []), batch = rows.filter((a) => taskIds.has(a.id)), total = queue().task_total || 0, finished = queue().task_finished || 0;
    $("task-progress").hidden = !total; const percent = total ? Math.round(finished/total*100) : 0;
    const isStopping = stopping(), counts = queueCounts();
    text("progress-label", isStopping ? `停止收尾 · ${counts.active} 个运行中 / ${counts.waiting} 个排队中` : anyRunning() ? `本轮已处理 ${finished} / ${total}` : `上轮任务已处理 ${finished} / ${total}（上轮批次）`); text("progress-percent", isStopping ? "等待退出" : `${percent}%`); $("progress").value = percent; $("progress").hidden = isStopping;
    const cExp = rows.filter((a)=>M.tabMatch(a,"exportable")).length, cVer = rows.filter((a)=>M.tabMatch(a,"verify")).length, cRec = rows.filter((a)=>M.tabMatch(a,"recoverable")).length, cIss = rows.filter((a)=>M.tabMatch(a,"issues")).length;
    const cDeact = rows.filter((a)=>a.error_code==="account_deactivated" && M.tabMatch(a,"issues")).length, cSucc = rows.filter((a)=>a.status==="success" && M.tabMatch(a,"issues")).length, cOther = Math.max(0, cIss - cDeact - cSucc);
    text("batch-result", isWebQueue() ? `网页已检查 ${queue().task_finished || 0} / ${queue().task_total || 0}。结果单独记录；验证码、超时不算停用。` : `全池实时：可导出 ${cExp} · 等验证 ${cVer} · 待处理 ${cRec} · 需检查 ${cIss}（停用 ${cDeact} / 非导出成功 ${cSucc} / 其他 ${cOther}），四标签合计 ${cExp+cVer+cRec+cIss} = 全部 ${rows.length}。`);
  }
  function render() {
    const known = new Set(state.accounts.map((a) => a.id)); for (const id of selected) if (!known.has(id)) selected.delete(id);
    const signature = JSON.stringify(state.formats);
    if (formatsSignature !== signature) {
      const previous = $("export-format").value; $("export-format").replaceChildren(...state.formats.map((f) => {const node=make("option", ({cockpit:"Cockpit Tools",cpa_zip:"CPA / CLIProxyAPI",sub2api:"sub2api"}[f.id] || f.label)); node.value=f.id; return node;}));
      if (state.formats.some((f)=>f.id===previous)) $("export-format").value=previous; formatsSignature=signature;
    }
    renderOverview(); renderRows();
  }
  async function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => { const next=await request("/api/state"); if(!Array.isArray(next.accounts)||!Array.isArray(next.formats)||!next.summary||!next.csrf_token) throw new Error("服务状态不完整，请重新启动工作台。"); state=next;if(!next.running&&!next.web_queue?.running)stopRequested=false;csrf=next.csrf_token;connected=true; text("connection","本机已连接"); $("connection").className="connection connected";$("connection-alert").hidden=true; text("last-updated",`刚刚更新 · ${new Date().toLocaleTimeString("zh-CN",{hour12:false})}`); render(); })();
    try { await refreshing; } finally { refreshing=null; }
  }
  async function act(fn, resultId) {
    if (busy) return false; busy=true; renderRows();
    try { await fn(); await refresh(); return true; }
    catch(error) { if(resultId) text(resultId,error.message||"操作未完成"); notice(error.message||"操作未完成，请重试。",true);return false; }
    finally { busy=false;renderRows(); }
  }
  function confirmAction(title, description, accept="确认", danger=false) {
    if(confirmResolve) return Promise.resolve(false);
    text("confirm-title",title);text("confirm-description",description);text("confirm-accept",accept);$("confirm-accept").className=danger?"primary danger":"primary";$("confirm-dialog").showModal();
    return new Promise((resolve)=>{confirmResolve=resolve;});
  }
  function finishConfirm(value) { const resolve=confirmResolve;confirmResolve=null;$("confirm-dialog").close();resolve?.(value); }
  async function runRows(rows) {
    if(!ready()||anyRunning()) return;
    const ids=rows.filter(unresolved).map((a)=>a.id);if(!ids.length)throw new Error(rows.some(M.blockedEmail) ? "所选账号需要邮箱验证码，但未配置收码链接。已停止后台重试；请点行内“手动邮箱验证”，取得本次验证码后完成。" : "当前范围没有可后台处理的未完成账号。成功和明确停用结果保持不变。");
    const workers=requestedWorkers();
    if(workers!=="auto"&&workers>8&&!await confirmAction("确认使用较高并发",`本轮将处理 ${ids.length} 个账号，同时运行 ${M.effectiveWorkers(ids.length, workers)} 路，可能明显增加内存占用。提高并发不会消除网站验证。`,"按此速度开始"))return;
    await act(async()=>{lastQueueKind="oauth";await request("/api/run",{ids,workers,mode:"background"});armRoundExport(ids);notice(`已开始处理 ${ids.length} 个账号；已成功和官网明确停用的账号已跳过；已知邮箱验证且未配置收码的项已跳过，请通过行内入口手动完成。`);});
  }
  async function runWebsiteChecks(rows = websiteRows()) {
    if (!ready() || anyRunning()) return;
    rows = rows.filter((a) => !websiteBlocked(a));
    if (!rows.length) throw new Error("当前范围没有可后台检查的账号。网页已确认需要邮箱验证码且未配置收码的账号，请使用“继续网页登录”手动完成；运行中账号请等待退出。");
    const workers = requestedWorkers();
    if (workers !== "auto" && workers > 8 && !await confirmAction("确认网页检查并发", `本轮检查 ${rows.length} 个账号，使用 ${M.effectiveWorkers(rows.length, workers)} 路独立浏览器；会占用较多内存。邮箱验证码和人机验证会单独记录，不会自动判停用。`, "开始网页检查")) return;
    await act(async () => { lastQueueKind="web"; await request("/api/web/run", {ids: rows.map((a) => a.id), workers}); notice(`已开始 ${rows.length} 个账号的 ChatGPT 网页后台检查；网站结果单独显示，不覆盖已有 Codex 授权或导出。`); });
  }
  async function openWebsiteWindow(id) {
    if (!account(id)) throw new Error("账号不存在，请刷新后重试。");
    if (!canOpenWebsite(id)) throw new Error(webOpenTitle(id));
    await act(async () => { lastQueueKind="web"; const result=await request("/api/web/open",{id}); notice(result.message || "已打开此账号的官方网页登录窗口。完成官网验证后会自动核对网页身份；原 Codex 结果保留。"); });
  }
  function openImport() { if(!ready()||anyRunning())return; text("import-result","");$("import-dialog").showModal(); }
  function invalidatePreview() { inputRevision++;previewData=null;$("import-preview").hidden=true;text("import-result","");renderControls(); }
  function clearImport() { $("import-text").value="";$("import-file").value="";text("file-name","");invalidatePreview(); }
  function importBody() {
    const clearUnlisted=Boolean($("import-clear-unlisted")?.checked);
    if(importMode==="paste")return {text:$("import-text").value,reauth_all:true,clear_unlisted:clearUnlisted};
    const file=$("import-file").files?.[0];if(!file)throw new Error("请先选择账号文件。");
    if(file.size>2_000_000)throw new Error("文件超过 2 MB，请拆分后导入。");
    if(!/\.(docx|txt|csv|json)$/i.test(file.name))throw new Error("请选择 DOCX、TXT、CSV 或 JSON 文件。");
    const body=new FormData();body.append("file",file);body.append("reauth_all","1");body.append("clear_unlisted",clearUnlisted?"1":"0");return body;
  }
  async function previewImport() {
    const revision=inputRevision;
    await act(async()=>{const data=await request("/api/import-preview",importBody());if(inputRevision!==revision)return;previewData=data;previewRevision=revision;
      text("preview-new",data.new_count||0);text("preview-duplicates",data.duplicates||0);text("preview-errors",data.errors?.length||0);
      $("preview-rows").replaceChildren(...(data.rows||[]).slice(0,50).map((a)=>{const row=make("div",undefined,"preview-row");const meta=(a.duplicate?"已有同邮箱 · 覆盖重新授权":a.has_totp?"新增 · 含验证器密钥":"新增 · 无验证器密钥")+(a.has_mail_code?" · 自动邮箱收码":"");row.append(make("span",a.email),make("span",meta));return row;}));
      const errors=(data.errors||[]).map((e)=>`第 ${e.line} 行：${e.error}`).join("\n");text("preview-error-list",errors);$("preview-error-list").hidden=!errors;$("import-preview").hidden=false;
      $("import-result")?.classList.add("is-info");text("import-result",data.detected?"本次识别到的账号（含列表中已有的同邮箱）将全部重新授权，不会跳过。":"没有识别到可导入账号，请按示例检查格式。");
    },"import-result");
  }
  async function importAccounts(andStart) {
    const taskCount=previewData?new Set((previewData.rows||[]).map(r=>String(r.email||"").toLowerCase())).size:0;
    if(!previewData||previewRevision!==inputRevision||taskCount<=0)throw new Error("请先检查并预览，确认有可导入的账号。");
    const workers=andStart?requestedWorkers():"auto";
    if(andStart&&workers!=="auto"&&workers>8&&!await confirmAction("全部重新导入并开始",`将对本次 ${taskCount} 个账号全部重新走官方登录（不跳过任何旧记录），使用 ${M.effectiveWorkers(taskCount, workers)} 路并发。`,"导入并开始"))return;
    await act(async()=>{const body=importBody();const data=await request(importMode==="file"?"/api/import-file":"/api/import",body);
      clearImport();await refresh();
      let started=false;const ids=Array.from(new Set(data.imported_ids||[]));
      if(andStart&&ids.length){await request("/api/run",{ids,workers,mode:"background",force:true});armRoundExport(ids);started=true;}
      const message=`已重导 ${data.imported||ids.length} 个账号（同邮箱全部覆盖重置，不沿用旧授权）`+(data.errors?.length?`，${data.errors.length} 行格式有误未导入。`:"。")+(started?`已开始对全部 ${ids.length} 个账号从零重新授权。`:"已全部置为待授权，未自动启动。");
      $("import-result")?.classList.add("is-info");text("import-result",message);$("import-dialog").close();notice(message);page=1;
    },"import-result");
  }
  async function openDetail(id) {
    detailId=id;updateDetail();$("detail-dialog").showModal();$("detail-logs").replaceChildren(make("li","正在读取最近记录…"));
    try{const data=await request(`/api/logs?account_id=${encodeURIComponent(id)}&recent=1&limit=12`);if(detailId===id)renderTimeline("detail-logs",data.events||[]);}catch(e){if(detailId===id)$("detail-logs").replaceChildren(make("li",e.message));}
  }
  function updateDetail() {
    const a=account(detailId);if(!a)return;const r=M.remedy(a);text("detail-email",a.email);text("detail-badge",M.label(a));$("detail-badge").className="badge "+a.status;text("detail-plan",M.plan(a));text("detail-remedy-title",r.title);text("detail-remedy-text",r.text);text("detail-stage",a.stage||"没有额外阶段信息");text("detail-error",a.error||"没有错误");text("detail-code",a.error_code||"");text("detail-action",r.action);$("detail-action").hidden=r.kind==="detail";$("detail-action").disabled=!ready()||(anyRunning()&&["run","edit"].includes(r.kind));$("detail-edit").hidden=a.status==="success";$("detail-edit").disabled=!ready()||anyRunning();
    const web = M.webResult(websiteResult(a.id), a.email);
    text("detail-web-status", web.label); text("detail-web-message", M.webContext(a, websiteResult(a.id)) || websiteResult(a.id)?.message || "尚未检查 ChatGPT 网页，不能仅凭 Codex 结果推断网页可用性。");
    $("detail-web-check").disabled = !ready() || anyRunning() || websiteBlocked(a); $("detail-web-check").title = websiteBlocked(a) ? "网页已确认需要邮箱验证码且未配置收码，后台重试无法补齐；请使用继续网页登录。" : "独立检查网页版，不覆盖 Codex 结果";
    text("detail-web-open", websiteResult(a.id)?.window_open ? "查看登录窗口" : "继续网页登录"); $("detail-web-open").disabled = !canOpenWebsite(a.id); $("detail-web-open").title = webOpenTitle(a.id);
    text("detail-plan-name", M.plan(a));
    text("detail-plan-raw", Array.isArray(a.plan_raw) && a.plan_raw.length ? a.plan_raw.join(" / ") : "官方授权结果未返回可识别的套餐字段");
    text("detail-plan-source", a.plan_source === "oauth_jwt_metadata" ? "本次已保存的 OAuth 授权结果" : "未取得套餐标签");
  }
  function openVerify(id) { const a=account(id);if(!a)return;verifyId=id;updateVerify();$("verify-dialog").showModal(); }
  function updateVerify() {
    const a=account(verifyId);if(!a)return;const r=M.remedy(a), done=a.status==="success";
    const winInfo=(state?.manual_windows||{})[a.id];
    text("verify-email",a.email);const factorHint=$("factor-choice-hint"); if(factorHint) factorHint.hidden=!(["email_otp_required","manual_required"].includes(a.error_code));
    if(done){text("verify-reason","Codex 授权已成功");text("verify-instructions","已拿到官方 Codex 授权并保存，可直接导出 JSON，无需再做网页端登录。");}
    else{text("verify-reason",winInfo?"独立验证窗口已打开":r.title);text("verify-instructions",(M.blockedEmail(a)||M.verificationHistory(a)?r.text+"\n":"")+(winInfo?"软件会在窗口里自动填写账号、密码和 2FA 并尝试收码；停在邮箱验证码或人机验证时，直接在窗口里操作即可。":"独立窗口模式：软件自动完成密码、2FA 和自动收码，你只需处理邮箱验证码或人机验证。只走 Codex 授权回调（回跳本机端口），不会跳网页版 Cloudflare 页面。"));}
    text("verify-status",done?"授权结果已保存，可导出。":winInfo?`窗口已打开：${winInfo.message||a.stage||"正在处理"}。窗口最长保留 20 分钟；点击下方按钮可把原窗口切到桌面最前（不会重开或中断进度）。`:"点击下方按钮即可直接为此账号打开独立验证窗口——不会停止后台批量任务，也不影响你已经打开的其他窗口，可同时开多个号分别验证。");
    $("verify-open").hidden=done;$("verify-open").disabled=!(connected&&state);text("verify-open",winInfo?"显示官方验证窗口（切到已打开的窗口，不中断）":"打开独立验证窗口（软件自动操作，不影响其他任务）");$("verify-check").disabled=!(connected&&state);
    $("verify-next").hidden=!done;$("verify-next").disabled=!ready()||!state.accounts.some((row)=>row.id!==a.id&&M.needsVerification(row));
  }
  function nextVerify(exclude="") { const a=state?.accounts.find((row)=>row.id!==exclude&&M.needsVerification(row));if(a)openVerify(a.id);else notice("当前没有其他待验证账号。"); }
  async function stopBackgroundBeforeVisible() {
    if (!anyRunning()) return;
    stopRequested = true;
    await request(webQueue().running?"/api/web/stop":"/api/stop",{});
    const deadline = Date.now() + 60000;
    while (anyRunning() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      await refresh();
    }
    stopRequested = false;
    if (anyRunning()) throw new Error("后台任务仍在退出，请稍等后再打开验证窗口。");
  }
  function openEdit(id) { if(anyRunning())throw new Error("先等待当前任务结束或停止任务，再修正资料。");const a=account(id);if(!a||a.status==="success")return;editId=id;text("edit-email",a.email);$("edit-password").value="";$("edit-totp").value="";text("edit-result","");renderControls();$("edit-dialog").showModal(); }
  function revealExportPanel() { const opener=$("b-open-export"); if(opener)opener.click(); $("export-card").scrollIntoView({behavior:"smooth",block:"nearest"}); }
  async function perform(id,kind) {
    const a=account(id);if(!a)return;
    if(kind==="verify")return openVerify(id);
    if(kind==="edit")return openEdit(id);
    if(kind==="run")return runRows([a]);
    if(kind==="export"){selected.clear();selected.add(id);$("export-scope-select").value="selected";renderRows(true);revealExportPanel();return;}
    return openDetail(id);
  }
  function renderTimeline(id,events) {$(id).replaceChildren(...events.slice().reverse().map((event)=>{const li=make("li");li.append(make("time",formatTime(event.at)),make("span",event.message));return li;}));if(!events.length)$(id).append(make("li","还没有这个账号的运行记录。"));}
  function formatTime(value){const date=new Date(value);return Number.isNaN(date.getTime())?"":date.toLocaleString("zh-CN",{hour12:false});}
  async function updateLogs() {
    const data=await request(logInitial?"/api/logs?recent=1&limit=60":`/api/logs?after=${lastLog}&limit=100`);
    if(!Array.isArray(data.events))throw new Error("运行记录暂不可用");
    if(logInitial)$("logs").replaceChildren();
    for(const event of data.events){if(!logInitial&&event.id<=lastLog)continue;const li=make("li");li.append(make("span",formatTime(event.at),"log-time"),make("span",event.email||"本机操作","log-email"),make("span",event.message||"","log-message"));$("logs").prepend(li);lastLog=Math.max(lastLog,event.id);}
    if(Number.isSafeInteger(data.last_id))lastLog=Math.max(lastLog,data.last_id);logInitial=false;
    while($("logs").children.length>100)$("logs").lastElementChild.remove();
    if(!$("logs").children.length)$("logs").append(make("li","暂无运行记录。","muted"));
  }
  function downloadBlob(blob,filename){const url=URL.createObjectURL(blob),link=make("a");link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
  function armRoundExport(ids) {
    pendingRoundExport = $("auto-export-round").checked ? {ids:[...ids],format:$("export-format").value} : null;
  }
  async function maybeExportFinishedRound() {
    if(!pendingRoundExport||busy||!connected||state?.running)return;
    const round=pendingRoundExport, taskIds=new Set(state?.task_ids||[]);
    if(round.ids.length!==taskIds.size||round.ids.some(id=>!taskIds.has(id)))return;
    pendingRoundExport=null;
    const eligible=state.accounts.filter(a=>round.ids.includes(a.id)&&M.exportable(a));
    if(!eligible.length){notice("本轮已结束，没有符合导出规则的成功账号；请查看具体结果，不生成空文件。");return;}
    await exportArtifact(false,round);
  }
  async function exportArtifact(copy,round=null){await act(async()=>{const rows=round?state.accounts.filter(a=>round.ids.includes(a.id)&&M.exportable(a)):exportRows(),format=state.formats.find((f)=>f.id===(round?round.format:$("export-format").value));if(!rows.length)throw new Error("这个范围没有合格的已授权账号。Business ProLite 与明确 Free/试用已排除导出。");if(!format||(copy&&!format.can_copy))throw new Error("这个格式请使用下载文件。");
    const params=new URLSearchParams({format:format.id,ids:rows.map((a)=>a.id).join(",")}),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);let response;
    try{response=await fetch(`/api/export?${params}`,{credentials:"same-origin",cache:"no-store",signal:controller.signal});}catch(e){throw new Error(e.name==="AbortError"?"导出超时，账号结果仍保留，请重试。":"导出连接失败，请检查本机服务。");}finally{clearTimeout(timer);}
    if(!response.ok){let message=`导出未完成（HTTP ${response.status}）`;try{const data=await response.json();message=data.error||message;}catch(_){}throw new Error(message);}
    const type=response.headers.get("Content-Type")||"";if(type.includes("text/html"))throw new Error("导出返回了非预期页面，请刷新后重试。");
    const count=Number(response.headers.get("X-Exported-Accounts"))||rows.length;
    if(copy){if(!navigator.clipboard?.writeText)throw new Error("当前浏览器不能复制到剪贴板，请改用下载。");const json=await response.text();try{const parsed=JSON.parse(json);if(parsed?.ok===false)throw new Error();}catch(_){throw new Error("结果不是有效授权 JSON，已取消复制。");}try{await navigator.clipboard.writeText(json);}catch(_){throw new Error("浏览器未允许复制，请使用下载文件。");}notice(`已复制 ${count} 个账号。到目标软件的 JSON 导入窗口粘贴即可，请勿公开分享。`);}
    else{let filename=format.id==="cpa_zip"?"cpa_accounts.zip":`${format.id}_accounts.json`;const disposition=response.headers.get("Content-Disposition")||"",utf=disposition.match(/filename\*=UTF-8''([^;]+)/i),plain=disposition.match(/filename="([^"]+)"|filename=([^;]+)/i);try{if(utf)filename=decodeURIComponent(utf[1]);else if(plain)filename=plain[1]||plain[2];}catch(_){}filename=filename.replace(/[\\/\x00-\x1f]/g,"_");downloadBlob(await response.blob(),filename);notice(`已下载 ${count} 个合格账号的${format.id==="cpa_zip"?"认证文件 ZIP；先解压再导入":" JSON；直接在目标软件导入"}。`);}
  });}
  for(const filter of tabFilters)on("tab-"+filter,"click",()=>setFilter(filter));
  on("stat-all","click",()=>setFilter("all"));on("stat-ready","click",()=>setFilter("exportable"));on("stat-verify","click",()=>setFilter("verify"));on("stat-issues","click",()=>setFilter("issues"));
  on("hero-action","click",()=>{if(heroKind==="import")openImport();else if(heroKind==="run")setFilter("recoverable");else if(heroKind==="verify")nextVerify();else if(heroKind==="verify-live"){const id=state.active_ids?.[0];if(id)openVerify(id);}else if(heroKind==="export")revealExportPanel();else setFilter("issues");});
  on("filter","change",()=>{page=1;renderRows(true);});on("sort","change",()=>{page=1;renderRows(true);});on("search","input",()=>{page=1;renderRows(true);});
  on("clear-search","click",()=>{$("search").value="";page=1;renderRows(true);$("search").focus();});
  on("empty-action","click",()=>{if(!state?.accounts.length)openImport();else{$("search").value="";setFilter("all");}});
  on("select-all","change",()=>{for(const a of pageRows())$("select-all").checked?selected.add(a.id):selected.delete(a.id);renderRows(true);});
  const selectFiltered=()=>{for(const a of filtered())selected.add(a.id);renderRows(true);};on("select-filtered","click",selectFiltered);on("select-filtered-more","click",selectFiltered);
  on("clear-selection","click",()=>{selected.clear();renderRows(true);});on("clear-selection-more","click",()=>{selected.clear();renderRows(true);notice("已取消全部勾选，没有删除账号。");});on("selection-export","click",()=>{$("export-scope-select").value="selected";renderControls();revealExportPanel();});
  on("prev-page","click",()=>{page--;renderRows(true);$("table-scroll").scrollTop=0;});on("next-page","click",()=>{page++;renderRows(true);$("table-scroll").scrollTop=0;});on("page-size","change",()=>{page=1;renderRows(true);});
  on("export-scope-select","change",renderControls);on("export-format","change",renderControls);on("download-btn","click",()=>exportArtifact(false));on("copy-btn","click",()=>exportArtifact(true));
  on("run-btn","click",()=>runRows(processingRows()));on("web-check-btn","click",()=>runWebsiteChecks());on("detail-web-check","click",()=>{const a=account(detailId); if(a) return runWebsiteChecks([a]);});on("detail-web-open","click",()=>openWebsiteWindow(detailId));
  on("worker-mode","change",()=>{if(!ready()||anyRunning())return;renderControls();});
  const updateManualWorkers=()=>{if(workerMode()!=="manual"||!ready()||anyRunning())return;manualWorkerValue=$("workers").value;renderControls();};
  on("workers","input",updateManualWorkers);on("workers","change",updateManualWorkers);
  for (const number of [1,3,5,8,20]) on("workers-" + number, "click", () => { if (!ready() || anyRunning()) return; $("worker-mode").value="manual";manualWorkerValue=String(number);renderControls(); });
  on("stop-btn","click",async()=>{
    if (!ready() || !anyRunning() || stopping()) return;
    stopRequested = true;
    renderOverview(); renderControls();
    const accepted = await act(async()=>{await request(webQueue().running?"/api/web/stop":"/api/stop",{});notice("停止请求已接收；未完成账号会保留为待继续，不等于账号停用。成功结果不会删除。");});
    if (!accepted && !queue().stopping) { stopRequested=false; renderOverview(); renderControls(); }
  });
  on("open-import","click",openImport);on("close-import","click",()=>$("import-dialog").close());on("clear-input","click",clearImport);on("import-dialog","close",clearImport);
  on("hide-import","change",()=>$("import-text").classList.toggle("sensitive",$("hide-import").checked));on("import-text","input",invalidatePreview);
  const changeImportMode=(mode)=>{importMode=mode;$("import-paste-panel").hidden=mode!=="paste";$("import-file-panel").hidden=mode!=="file";for(const kind of ["paste","file"]){$("import-tab-"+kind).classList.toggle("active",kind===mode);$("import-tab-"+kind).setAttribute("aria-pressed",String(kind===mode));}invalidatePreview();};
  on("import-tab-paste","click",()=>changeImportMode("paste"));on("import-tab-file","click",()=>changeImportMode("file"));
  on("import-file","change",()=>{invalidatePreview();const file=$("import-file").files?.[0];text("file-name",file?`已选择：${file.name}`:"");if(file)return previewImport();});
  on("preview-btn","click",previewImport);on("import-only-btn","click",()=>importAccounts(false));on("import-start-btn","click",()=>importAccounts(true));
  on("close-detail","click",()=>$("detail-dialog").close());on("detail-action","click",()=>{const a=account(detailId);if(a){$("detail-dialog").close();return perform(a.id,M.remedy(a).kind);}});on("detail-edit","click",()=>{$("detail-dialog").close();openEdit(detailId);});
  on("copy-email-btn","click",async()=>{if(!navigator.clipboard?.writeText)throw new Error("浏览器不支持复制，请直接选择邮箱文字复制。");await navigator.clipboard.writeText(account(detailId)?.email||"");notice("已复制邮箱，没有复制密码或验证码。");});
  on("close-verify","click",()=>$("verify-dialog").close());on("verify-check","click",()=>act(async()=>{await refresh();notice(account(verifyId)?.status==="success"?"登录成功，结果已保存。":"已更新到最新结果；未完成时请继续官方窗口里的验证。");}));
  on("verify-open","click",()=>act(async()=>{if(!verifyId)throw new Error("请选择需要验证的账号。");if(account(verifyId)?.status==="success")throw new Error("此账号 Codex 授权已成功，可直接导出，无需重复验证。");const r=await request("/api/manual/open",{id:verifyId});notice(r.message||"已打开独立官方验证窗口，软件自动操作，你只需在需要时完成邮箱码或人机验证。");}));on("verify-next","click",()=>{const exclude=verifyId;$("verify-dialog").close();nextVerify(exclude);});
  on("close-edit","click",()=>$("edit-dialog").close());on("cancel-edit","click",()=>$("edit-dialog").close());on("edit-dialog","close",()=>{$("edit-password").value="";$("edit-totp").value="";editId="";});on("edit-password","input",renderControls);on("edit-totp","input",renderControls);
  on("save-edit","click",()=>act(async()=>{const body={id:editId};if($("edit-password").value)body.password=$("edit-password").value;if($("edit-totp").value.trim())body.totp_secret=$("edit-totp").value.trim();await request("/api/account/update",body);$("edit-dialog").close();notice("资料已保存，账号已回到待处理。点击“开始”后才会重新登录。");},"edit-result"));
  on("failure-export-btn","click",()=>{const rows=scoped().filter((a)=>["failed","needs_manual","cancelled"].includes(a.status)).map((a)=>({email:a.email,status:M.label(a),error_code:a.error_code||"",next_step:M.remedy(a).text,error:a.error||""}));if(!rows.length)throw new Error("当前范围没有需要处理的问题。");downloadBlob(new Blob([JSON.stringify(rows,null,2)],{type:"application/json;charset=utf-8"}),"账号问题清单.json");notice(`已下载 ${rows.length} 个账号的问题及下一步，不含密码、验证器密钥或 Token。`);});
  on("delete-btn","click",async()=>{const ids=[...selected];if(!ids.length||anyRunning())return;const examples=state.accounts.filter((a)=>selected.has(a.id)).slice(0,3).map((a)=>a.email).join("\n");if(!await confirmAction(`删除所选 ${ids.length} 个账号？`,`将永久删除这些账号在本工具中的资料和授权结果，不能在界面恢复。不会删除官网账号，也不影响已下载文件。\n\n${examples}\n\n如果只是密码或密钥不对，建议取消并使用“修正资料”。`,"确认删除",true))return;await act(async()=>{await request("/api/delete",{ids});selected.clear();notice("已删除所选本机记录。");});});
  on("confirm-accept","click",()=>finishConfirm(true));on("confirm-cancel","click",()=>finishConfirm(false));on("close-confirm","click",()=>finishConfirm(false));on("confirm-dialog","cancel",()=>{const resolve=confirmResolve;confirmResolve=null;resolve?.(false);});
  on("help-btn","click",()=>$("help-dialog").showModal());on("close-help","click",()=>$("help-dialog").close());on("dismiss-notice","click",()=>{$("notice").hidden=true;});
  async function poll() {
    clearTimeout(pollTimer);
    try{if(!busy){await refresh();await maybeExportFinishedRound();if($("logs-panel").open)try{await updateLogs();}catch(_){/* Log failure must not obscure usable account results. */}}}
    catch(_){connected=false;$("connection").className="connection disconnected";text("connection","连接中断，自动重连中");$("connection-alert").hidden=false;renderControls();}
    finally{pollTimer=setTimeout(poll,anyRunning()?1800:6000);}
  }
  on("refresh-btn","click",poll);on("reconnect-btn","click",poll);on("logs-panel","toggle",()=>{if($("logs-panel").open&&connected)return updateLogs();});
  renderControls();poll();
})();



/* B_WORKBENCH_PRESENTATION_ENTRY: load layout assets only after original app initialization. */
;(() => {
 try {
  if(!document.head||document.getElementById('b-workbench-style'))return;
  const link=document.createElement('link');link.id='b-workbench-style';link.rel='stylesheet';
  link.href='/static/workbench-b.css?v=3.6.12-count-consistency';
  link.addEventListener('load',()=>{
   if(document.getElementById('b-workbench-script'))return;
   const script=document.createElement('script');script.id='b-workbench-script';
   script.src='/static/workbench-b.js?v=3.6.12-count-consistency';script.async=true;
   script.addEventListener('load',()=>{
    if(document.getElementById('b-color-script'))return;
    const color=document.createElement('script');color.id='b-color-script';
    color.src='/static/workbench-color.js?v=3.6.12-count-consistency';color.async=true;document.head.appendChild(color);
    if(!document.getElementById('b-liquid-script')){
     const glass=document.createElement('script');glass.id='b-liquid-script';
     glass.src='/static/workbench-glass.js?v=3.6.12-count-consistency';glass.async=true;document.head.appendChild(glass);
    }
   },{once:true});
   document.head.appendChild(script);
  },{once:true});
  document.head.appendChild(link);
 }catch(_){}
})();
