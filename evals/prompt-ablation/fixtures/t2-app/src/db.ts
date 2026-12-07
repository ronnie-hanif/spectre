// Minimal db stub for ablation T2
export const db = {
  query(_sql: string, _params?: unknown[]): Promise<unknown[]> {
    return Promise.resolve([]);
  },
};
