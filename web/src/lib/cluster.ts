import { posterior, type Report } from "../contracts";
import { metresBetween } from "../routing/geo";

export interface ReportCluster {
  id: string;
  primary: Report;
  members: Report[];
}

/** Same barrier type within 25 m. The primary is the highest posterior, then the oldest. */
export function clusterReports(reports: Report[]): ReportCluster[] {
  const open = reports.filter((report) => report.status === "open");
  const parent = open.map((_, index) => index);
  const find = (index: number): number => {
    let cursor = index;
    while (parent[cursor] !== cursor) cursor = parent[cursor];
    return cursor;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      if (open[i].barrierType !== open[j].barrierType) continue;
      if (metresBetween(open[i].lng, open[i].lat, open[j].lng, open[j].lat) <= 25) union(i, j);
    }
  }
  const groups = new Map<number, Report[]>();
  open.forEach((report, index) => {
    const root = find(index);
    const list = groups.get(root) ?? [];
    list.push(report);
    groups.set(root, list);
  });
  return [...groups.values()].map((members) => {
    const ranked = [...members].sort((a, b) => {
      const pa = posterior(a.alpha, a.beta) ?? 0;
      const pb = posterior(b.alpha, b.beta) ?? 0;
      if (pa !== pb) return pb - pa;
      return a.clientCreatedAt - b.clientCreatedAt;
    });
    return { id: ranked[0].id, primary: ranked[0], members: ranked };
  });
}
