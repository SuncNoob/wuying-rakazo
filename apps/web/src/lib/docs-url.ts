const DOCS = "https://github.com/SuncNoob/wuying-rakazo/blob/main/docs";

/** This edition's own docs: the Chinese index for a Chinese reader, else the quick start. */
export function docsUrl(chinese: boolean): string {
  return `${DOCS}/${chinese ? "zh-CN/README.md" : "rakazo-com-cn.md"}`;
}
