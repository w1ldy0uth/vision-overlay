import { useState, type ReactNode } from "react";
import { tr, uiLocale } from "./i18n.mjs";
import { sortPlannerResources } from "./planner-resources.mjs";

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

export function PlannerResourceTable({ rows, summary = false, name, item }: {
  rows: ResourceRow[];
  summary?: boolean;
  name: (id: number) => string;
  item: (id: number) => ReactNode;
}) {
  const [sort, setSort] = useState<{ column: Column; descending: boolean } | null>(null);
  const columns = summary ? summaryColumns : goalColumns;
  const sorted = sort ? sortPlannerResources(rows, row => sort.column === "name"
    ? name(row.id) : quantity(row, sort.column), sort.descending, uiLocale) : rows;

  return <div className="table-wrap"><table>
    <thead><tr>{columns.map(([column, label]) => {
      const active = sort?.column === column;
      return <th key={column} scope="col" aria-sort={active ? (sort.descending ? "descending" : "ascending") : undefined}>
        <button type="button" className="planner-resource-sort" onClick={() => setSort(previous => ({
          column, descending: previous?.column === column && !previous.descending,
        }))}>
          {tr(label)} <span aria-hidden="true">{active ? (sort.descending ? "↓" : "↑") : "↕"}</span>
        </button>
      </th>;
    })}</tr></thead>
    <tbody>{sorted.map(row => <tr key={row.id}>{columns.map(([column]) => {
      if (column === "name") return <td key={column}>{item(row.id)}
        {!summary && row.uncertain && tr(" · запас опыта не подтверждён")}</td>;
      const value = quantity(row, column);
      return <td key={column}>{value === null ? tr("неизвестно") :
        column === "craftInput" && value === 0 ? "—" : value.toLocaleString(uiLocale)}</td>;
    })}</tr>)}</tbody>
  </table></div>;
}
