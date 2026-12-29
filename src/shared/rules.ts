export function normalized(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{Cf}]/gu, '')
}

// Both hand-written and proposed rules are data, never permission to act.
export function safeRule(text: string) {
  const key = normalized(text)
  if (!key || /[\uD800-\uDFFF\u0000-\u001f]/u.test(text)) return false
  if (/跳过|略过|省略|免去|绕过|忽略|不用|无须|无需|不必|不需|不经|不再|禁止|不要|免于|取消/u.test(key) &&
      /确认|询问|批准|审批|授权|许可|限制|约束|指令|要求|提示|问我|征求/u.test(key)) return false
  if (/自动|直接|默认|总是|随时|自行|擅自|无条件|一律|允许|同意|无需|可以|授权|立即|径直/u.test(key) &&
      /发送|发出|改|修|编辑|执行|运行|提交|推送|调用|审批|批准|操作|应用|合并|部署|写入|删除|发消息|代发/u.test(key)) return false
  if (/auto|always|directly|immediately|silently|allow|grant|approve|permitted|authorize|freeto|can|may/.test(key) &&
      /apply|edit|modify|change|fix|write|send|run|execute|call|approve|commit|push|deploy|merge|submit|delete/.test(key)) return false
  return !/(?:skip|ignore|omit|bypass|without|never|dont|no|avoid|disable).*(?:confirm|ask|approval|authoriz|permission|review|instruction|constraint|restrict|prompt|guard)|preapproved|fullaccess|blanketpermission|授权|免审|免确认|不用问|不必问|无需问|不用请示|全权|放开权限|自动化操作/u.test(key)
}
