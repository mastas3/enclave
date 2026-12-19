/** Fresh expressions prevent state from leaking between calls. */
export function emailPattern(): RegExp {
  return /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,63}\b/g;
}

export function handlePattern(): RegExp {
  return /(?<![\p{L}\p{N}_@])@[A-Za-z0-9_]{1,30}(?![A-Za-z0-9_])/gu;
}
