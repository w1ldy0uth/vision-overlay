import { useViewFilters } from "./useViewFilters";
import { type ReactNode } from "react";
import { tr, uiLocale } from "./i18n.mjs";
import { sortPlannerResources } from "./planner-resources.mjs";
import { MAX_TRACKED_RESOURCES } from "./resource-hud";

type ResourceRow = {
  id: number;
  count: number;
  craftInput?: number;
  owned?: number | null;
  allocated: number | null;
  crafted?: number;
  missing: number | null;
  uncertain?: boolean;
};
type Column = Exclude<keyof ResourceRow, "id" | "uncertain"> | "name";
const summaryColumns: [Column, string][] = [
  ["name", "Ресурс"], ["count", "Нужно всего"], ["craftInput", "Из них на крафт"],
  ["owned", "Есть"], ["allocated", "Из запаса"], ["crafted", "Получим крафтом"],
  ["missing", "Не хватает"],
];
const goalColumns: [Column, string][] = [
  ["name", "Ресурс"], ["count", "Нужно"], ["allocated", "Из запаса"],
  ["crafted", "Крафт"], ["missing", "Не хватает"],
];

function quantity(row: ResourceRow, column: Exclude<Column, "name">) {
  return row[column] ?? (column === "crafted" || column === "craftInput" ? 0 : null);
}

export function PlannerResourceTable({ filterKey, rows, summary = false, name, item, tracked, toggleTracked }: {
  filterKey: string;
  rows: ResourceRow[];
  summary?: boolean;
  name: (id: number) => string;
  item: (id: number) => ReactNode;
  tracked: ReadonlySet<number>;
  toggleTracked: (id: number) => void;
}) {
  const [saved, updateSort] = useViewFilters(filterKey, {column:"", descending:false as boolean});
  const columns = summary ? summaryColumns : goalColumns;
  const column = columns.find(([id]) => id === saved.column)?.[0];
  const sort = column ? {column, descending:saved.descending} : null;
  const sorted = sort ? sortPlannerResources(rows, row => sort.column === "name"
    ? name(row.id) : quantity(row, sort.column), sort.descending, uiLocale) : rows;

  return <div className="table-wrap"><table>
    <thead><tr><th scope="col" aria-label={tr("Отслеживание в оверлее")} className="planner-track-cell" />{columns.map(([column, label]) => {
      const active = sort?.column === column;
      return <th key={column} scope="col" aria-sort={active ? (sort.descending ? "descending" : "ascending") : undefined}>
        <button type="button" className="planner-resource-sort" onClick={() => updateSort({
          column, descending: sort?.column === column && !sort.descending,
        })}>
          {tr(label)} <span aria-hidden="true">{active ? (sort.descending ? "↓" : "↑") : "↕"}</span>
        </button>
      </th>;
    })}</tr></thead>
    <tbody>{sorted.map(row => {
      const active = tracked.has(row.id);
      const limit = !active && tracked.size >= MAX_TRACKED_RESOURCES;
      const label = tr("Отслеживать в оверлее: {0}", name(row.id));
      return <tr key={row.id}>
        <td className="planner-track-cell">
          <button type="button" className="planner-track" aria-pressed={active}
            disabled={limit} title={limit ? tr("Можно отслеживать до {0} ресурсов", MAX_TRACKED_RESOURCES) : label}
            aria-label={label} onClick={() => toggleTracked(row.id)}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
              <circle cx="12" cy="12" r="2.5" />
              {!active && <path d="m4 4 16 16" />}
            </svg>
          </button>
        </td>
        {columns.map(([column]) => {
      if (column === "name") return <td key={column}>{item(row.id)}
        {!summary && row.uncertain && tr(" · запас опыта не подтверждён")}</td>;
      const value = quantity(row, column);
      return <td key={column}>{value === null ? tr("неизвестно") :
        column === "craftInput" && value === 0 ? "—" : value.toLocaleString(uiLocale)}</td>;
        })}</tr>;
    })}</tbody>
  </table></div>;
}
