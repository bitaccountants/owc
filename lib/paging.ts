/** The page sizes every list offers, as on the Applications page. */
export const PAGE_SIZES = [50, 100, 200] as const;
export const DEFAULT_PAGE_SIZE = 50;

type Param = string | string[] | undefined;
const one = (value: Param) => (Array.isArray(value) ? value[0] : value) ?? "";

/** Reads `page` and `size` from the address, keeping both within range. */
export function readPaging(params: { page?: Param; size?: Param }) {
  const size = Number(one(params.size));
  const pageSize = (PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_PAGE_SIZE;
  const page = Math.max(1, Math.floor(Number(one(params.page)) || 1));
  return { page, pageSize };
}

/** The page to show for `total` rows: a page past the end (an old link) becomes the last page. */
export function clampPage(page: number, pageSize: number, total: number) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return { page: Math.min(page, pages), pages };
}
