declare module 'papaparse' {
  export interface ParseConfig {
    delimiter?: string;
    skipEmptyLines?: boolean | 'greedy';
  }
  export interface ParseResult<T = unknown> {
    data: T[];
    errors: Array<{ message: string; row?: number }>;
  }
  export interface UnparseConfig {
    delimiter?: string;
    newline?: string;
  }
  const Papa: {
    parse<T = string[]>(input: string, config?: ParseConfig): ParseResult<T>;
    unparse(data: unknown[][], config?: UnparseConfig): string;
  };
  export default Papa;
}
