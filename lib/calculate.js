/** Works out a sum written as text. Only numbers, + - * / and brackets, so nothing can be run. */
export function calculate(text) {
  const parts = String(text ?? "").replace(/[£,]/g, "").replace(/×/g, "*").replace(/÷/g, "/").match(/\d+(?:\.\d+)?|\.\d+|[-+*/()%]|\S/g) ?? [];
  let at = 0;
  const fail = () => { throw new Error("can't read that sum"); };
  function value() {
    const part = parts[at++];
    let n;
    if (part === "-") return -value();
    if (part === "+") return value();
    if (part === "(") {
      n = sum();
      if (parts[at++] !== ")") fail();
    } else if (/^[\d.]/.test(part ?? "")) n = Number(part);
    else fail();
    // A percent sign straight after a number means a hundredth of it.
    while (parts[at] === "%") { at += 1; n /= 100; }
    return n;
  }
  function product() {
    let n = value();
    while (parts[at] === "*" || parts[at] === "/") n = parts[at++] === "*" ? n * value() : n / value();
    return n;
  }
  function sum() {
    let n = product();
    while (parts[at] === "+" || parts[at] === "-") n = parts[at++] === "+" ? n + product() : n - product();
    return n;
  }
  const answer = sum();
  if (at !== parts.length || !Number.isFinite(answer)) fail();
  return Number(answer.toFixed(10));
}
