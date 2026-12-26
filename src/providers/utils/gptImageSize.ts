export function playfulGptImageOptions(aspectRatio: string) {
  if (aspectRatio === "1:1") return { size: "816x816", quality: "low" };
  if (aspectRatio === "3:2") return { size: "1008x672", quality: "low" };
  return undefined;
}
