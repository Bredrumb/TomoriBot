// Only identity impersonation, where replyAsPersona is unset, may write or post as the attributed user.
export function isIdentityImpersonation(flags: { isUserImpersonation?: boolean; replyAsPersona?: boolean }): boolean {
  return flags.isUserImpersonation === true && flags.replyAsPersona !== true;
}
