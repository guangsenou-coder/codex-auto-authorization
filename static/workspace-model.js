"use strict";
/* Pure display/selection policy. No credentials, storage, network, or login side effects. */
window.WorkspaceModel = (() => {
  const MAX_WORKERS = 20;
  const AUTO_MAX_WORKERS = 5;
  // A preview only: the server resolves concurrency again using eligible rows.
  function effectiveWorkers(count, requested = "auto") {
    const total = Number.isInteger(count) && count > 0 ? count : 0;
    const limit = requested === "auto" || requested === null ? AUTO_MAX_WORKERS : Number.isInteger(requested) && requested >= 1 && requested <= MAX_WORKERS ? requested : 0;
    return Math.min(total, limit);
  }
  const soft = new Set(["manual_required", "page_unrecognized", "navigation_failed", "timeout", "network_error", "browser_closed", "browser_failed", "token_exchange_failed", "callback_port_busy", "port_in_use"]);
  const manual = new Set(["email_otp_required", "sms_otp_required", "sso_required", "captcha_required", "browser_verification_required"]);
  const errorNames = { account_deactivated: "Codex 提示停用（网页待核）", invalid_password: "密码需要核对", invalid_totp: "验证器密钥有误", totp_rejected: "验证器码被拒绝", email_otp_required: "需要邮箱验证码", sms_otp_required: "等短信验证码", sso_required: "需要第三方登录", captcha_required: "需要人机验证", browser_verification_required: "需要浏览器验证", manual_required: "登录需要确认", page_unrecognized: "页面未能继续", browser_closed: "登录窗口已关闭", browser_failed: "浏览器启动失败", navigation_failed: "登录页加载失败", timeout: "登录超时", network_error: "网络连接失败", token_exchange_failed: "授权结果获取失败", callback_port_busy: "回调端口被占用", port_in_use: "回调端口被占用", identity_mismatch: "返回账号不一致", oauth_denied: "授权被取消" };
  const exportable = (a) => a.status === "success" && a.plan_type !== "self_serve_business_prolite" && a.export_reason !== "excluded_business_prolite" && (typeof a.exportable === "boolean" ? a.exportable : a.is_free !== true && a.plan_type !== "free" && a.plan_type !== "trial" && (a.is_plus === true || a.is_team === true || a.plan_type === "pro" || a.plan_type === "unknown"));
  const plan = (a) => a.status !== "success" ? "未完成登录（套餐待获取）" : a.plan_label || ({ plus: "Plus", team: "Team", free: "Free", pro: "Pro", prolite: "Pro Lite", promax: "Pro Max", go: "Go", business: "Business", self_serve_business_prolite: "Business ProLite", self_serve_business_usage_based: "Business 按量计费", enterprise: "Enterprise", edu: "Edu" }[a.plan_type] || (a.is_team ? "Team" : a.is_plus ? "Plus" : "套餐信息未返回"));
  // A known official challenge survives task cancellation. Never infer one from a timeout.
  const challengeCode = (a) => !["success", "running"].includes(a.status) && manual.has(a.error_code) ? a.error_code : "";
  const verificationHistory = (a) => ["cancelled", "failed"].includes(a.status) && !challengeCode(a) && (!a.error_code || a.error_code === "cancelled" || soft.has(a.error_code)) && a.verification_history?.source === "previous_attempt" && a.verification_history?.code === "email_otp_required" ? a.verification_history : null;
  const hasMail = (a) => a.has_mail_code === true || a.has_mail_code === 1;
  const blockedEmail = (a) => challengeCode(a) === "email_otp_required" && !hasMail(a);
  const backgroundEligible = (a) => a.status !== "success" && a.status !== "running" && a.error_code !== "account_deactivated" && !blockedEmail(a);
  const recoverable = (a) => backgroundEligible(a) && (challengeCode(a) ? challengeCode(a) === "email_otp_required" && hasMail(a) : a.status === "pending" || a.status === "cancelled" || (["failed", "needs_manual"].includes(a.status) && soft.has(a.error_code)));
  const needsVerification = (a) => !["success", "running"].includes(a.status) && (a.status === "needs_manual" || !!challengeCode(a));
  const label = (a) => a.status === "success" ? (exportable(a) ? "可导出" : "已登录 · 不导出") : a.status === "running" ? "正在处理" : challengeCode(a) ? errorNames[challengeCode(a)] : verificationHistory(a) ? "本轮未完成 · 上次需邮箱" : a.status === "pending" ? "待处理" : a.status === "cancelled" ? "待继续（上次已中断）" : errorNames[a.error_code] || "需要检查";
  function remedy(a) {
    if (a.status === "running") return {title: "正在自动处理，请稍等", text: "状态会自动更新。无需反复点击开始。", action: "查看进度", kind: "detail"};
    if (a.status === "success") return exportable(a) ? {title: "登录完成，可以导出", text: !a.plan_type || ["unknown","unrecognized"].includes(a.plan_type) ? "套餐标签未完整识别；按你的规则保留导出资格，不会把它冒充 Plus 或 Pro。" : `套餐：${plan(a)}。选择目标软件后下载，或直接复制 JSON。`, action: "导出该账号", kind: "export"} : {title: "已登录，按你的规则不导出", text: a.plan_type === "self_serve_business_prolite" || a.export_reason === "excluded_business_prolite" ? "Business ProLite 已从导出范围排除；账号记录仍保留，没有删除。" : "Free/免费/试用账号已从导出范围排除；账号和登录结果仍保留。", action: "查看结果", kind: "detail"};
    if (a.error_code === "account_deactivated") return {title: "Codex 授权页提示停用，网页版尚待核实", text: "这里只记录 Codex 授权结果，不能等同于网页已确认。可在账号详情点“检查这个账号的网页版”独立复核，不会覆盖原记录。", action: "查看详情", kind: "detail"};
    if (["invalid_password", "invalid_totp", "totp_rejected"].includes(a.error_code)) return {title: errorNames[a.error_code], text: a.error_code === "invalid_password" ? "核对并修正本机保存的密码，再重新处理。留空不会覆盖旧资料。" : "核对长期验证器密钥是否仍有效；这里不需要填写当次六位动态码。", action: "修正资料", kind: "edit"};
    if (challengeCode(a) === "email_otp_required") return hasMail(a) ? {title:"官网要求额外邮箱验证",text:"重试仍先使用密码和验证器；只有官网在此之后额外要求邮箱码时，才用备用链接自动收码。没有新码时保留待验证，不会乱填旧码。",action:"按密码/2FA重试",kind:"run"} : {title: "需要邮箱验证码 · 未配置收码", text: "官网已要求邮箱验证码，但此账号未配置收码链接。已跳过后台自动重试；请取得邮箱验证码后在官方窗口完成验证，验证器动态码不能代替邮箱收件。没有邮箱访问权限时，无法继续，不会误报成功。", action: "手动邮箱验证", kind: "verify"};
    if (needsVerification(a)) return {title: errorNames[challengeCode(a)] || errorNames[a.error_code] || "需要你确认一次", text: "在官方窗口完成当前验证。其他账号结果会保留，不会全部重跑。", action: "去验证", kind: "verify"};
    if (verificationHistory(a)) return {title:"上次需邮箱验证，本轮尚未确认", text:"历史记录曾遇到邮箱验证码，不代表本轮已确认同一问题。" + (hasMail(a) ? "此账号已配置收码，可重新检查；也可打开官方窗口核实。" : "此账号未配置收码，建议取得邮箱访问权限后打开官方窗口核实；后台重试不会替代邮箱验证码。"), action:"打开官方窗口核实", kind:"verify"};
    if (a.status === "cancelled") return {title:"上次任务中断，账号状态尚未确认", text:"这是任务取消或程序重启后的待继续状态，不代表账号停用；点击一键处理可重新检查。",action:"继续处理",kind:"run"};
    if (recoverable(a)) return {title: a.status === "pending" ? "已准备好，等待开始" : "可以正常重试一次", text: "只处理本账号，成功账号不会重复登录。页面异常仍会先自动复核。", action: a.status === "pending" ? "开始" : "重试", kind: "run"};
    return {title: errorNames[a.error_code] || "需要检查登录结果", text: "先查看具体原因；如资料有误，可直接修正，不用删除再导入。", action: "查看详情", kind: "detail"};
  }
  function matches(a, filter) {
    return filter === "all" || a.status === filter || a.error_code === filter || challengeCode(a) === filter ||
      (filter === "exportable" && exportable(a)) || (filter === "recoverable" && recoverable(a)) ||
      (filter === "verify" && needsVerification(a)) || (filter === "issues" && a.status === "failed") ||
      (filter === "plan_plus" && a.status === "success" && plan(a) === "Plus") ||
      (filter === "plan_team" && a.status === "success" && plan(a) === "Team") ||
      (filter === "plan_business" && a.status === "success" && (a.plan_group === "Business" || plan(a).startsWith("Business"))) ||
      (filter === "plan_pro" && a.status === "success" && ["Pro", "Pro Lite", "Pro Max"].includes(plan(a))) ||
      (filter === "plan_free" && a.status === "success" && plan(a) === "Free");
  }
  // Tab partition: strictly mutually exclusive and collectively exhaustive for every account.
  // Badges, list filtering (for tab filters), summary cards and the progress summary all use tabMatch.
  function tabMatch(a, filter) {
    if (filter === "all") return true;
    if (exportable(a)) return filter === "exportable";
    if (a.status === "running" || backgroundEligible(a)) return filter === "recoverable";
    if (needsVerification(a)) return filter === "verify";
    return filter === "issues";
  }
  function webResult(result, expectedEmail="") {
    if (!result) return {label:"网页版：未检查",kind:"not-checked"};
    const verified = result.identity_verified === true && String(result.checked_email || "").toLowerCase() === String(expectedEmail).toLowerCase();
    if (result.status === "login_success" && verified) {
      const plan = result.plan_type === "plus" ? " · Plus" : result.plan_type === "free" ? " · Free" : " · 套餐未确认";
      return {label:"网页版：可登录" + plan,kind:"success"};
    }
    const labels={account_deactivated:"官网明确停用",email_otp_required:"仍需邮箱验证码",browser_verification_required:"需浏览器验证",sms_otp_required:"需短信验证码",sso_required:"需第三方登录",invalid_password:"密码需核对",totp_rejected:"验证器码被拒绝",timeout:"超时，尚未确认",network_error:"网络异常，尚未确认",browser_failed:"浏览器异常，尚未确认",identity_mismatch:"账号不匹配，未确认",cancelled:"检查已中断，待继续",queued:"排队检查中",running:"正在检查",checking:"正在检查"};
    return {label:"网页版："+(labels[result.status]||"尚未确认"),kind:result.status === "account_deactivated"?"deactivated":"pending"};
  }
  const webContinuable = (result) => !!result && (result.window_open === true || ["browser_verification_required","email_otp_required","sms_otp_required","sso_required","timeout","network_error","browser_failed","unrecognized","cancelled"].includes(result.status));
  function webContext(account, result) {
    if (!webContinuable(result)) return "";
    if (result.status === "login_success" && result.identity_verified === true && String(result.checked_email || "").toLowerCase() === String(account.email || "").toLowerCase()) return "网页版身份已确认，登录窗口仍保留；可点击查看，不会重新登录。";
    const problem = result.status === "browser_verification_required" ? "网页版尚未登录，需完成官网浏览器或人机验证" : result.status === "email_otp_required" ? "网页版尚未登录，仍需完成邮箱验证" : "网页版尚未确认登录，需继续查看官方页面";
    return (account.status === "success" ? `Codex 已完成${exportable(account) ? `、${plan(account)} 可导出` : ""}；` : "") + problem + "。点击“继续网页登录”打开对应账号窗口；完成后自动核对网页身份，不影响 Codex 结果。";
  }
  return { MAX_WORKERS, effectiveWorkers, challengeCode, verificationHistory, blockedEmail, backgroundEligible, exportable, plan, recoverable, needsVerification, label, remedy, matches, tabMatch, errorNames, webResult, webContinuable, webContext };
})();


