const VERSION_PATTERN =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function isValidVersion(value: string): boolean {
  return VERSION_PATTERN.test(value);
}

export function compareVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const match = VERSION_PATTERN.exec(value);
    if (!match) throw new Error(`Invalid semantic version: ${value}`);
    return {
      core: [BigInt(match[1]!), BigInt(match[2]!), BigInt(match[3]!)],
      pre: match[4]?.split("."),
    };
  };
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < 3; index++) {
    const one = left.core[index] ?? 0n;
    const two = right.core[index] ?? 0n;
    if (one !== two) return one < two ? -1 : 1;
  }
  if (!left.pre && !right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;

  const length = Math.max(left.pre.length, right.pre.length);
  for (let index = 0; index < length; index++) {
    const one = left.pre[index];
    const two = right.pre[index];
    if (one === undefined) return -1;
    if (two === undefined) return 1;
    if (one === two) continue;
    const oneNumeric = /^\d+$/.test(one);
    const twoNumeric = /^\d+$/.test(two);
    if (oneNumeric && twoNumeric) {
      const numericOne = BigInt(one);
      const numericTwo = BigInt(two);
      return numericOne < numericTwo ? -1 : 1;
    }
    if (oneNumeric !== twoNumeric) return oneNumeric ? -1 : 1;
    return one < two ? -1 : 1;
  }
  return 0;
}
