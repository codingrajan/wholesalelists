// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, redirect, useActionData, useLoaderData, useNavigation } from "react-router";
import { type Query, withShop } from "../db.server";
import { applyMatrix } from "../import/apply.server";
import { describePlan } from "../import/describe";
import { readCsv } from "../import/form.server";
import {
  type MatrixCompany,
  type MatrixList,
  guessCompanyColumns,
  planMatrix,
} from "../import/matrix";
import { skuIndex } from "../import/sku-index.server";
import { getPriceList, listPriceLists, validateList } from "../price-lists.server";
import { requireShop } from "../session.server";

async function companiesAndLists(
  q: Query,
): Promise<{ companies: MatrixCompany[]; lists: MatrixList[] }> {
  const { rows } = await q("select id, name, list_id from companies order by lower(name)");
  const companies = rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    listId: r.list_id ? String(r.list_id) : null,
  }));
  const lists: MatrixList[] = [];
  for (const l of await listPriceLists(q)) {
    const full = await getPriceList(q, l.id);
    if (full) lists.push({ id: full.id, name: full.name, entries: full.entries });
  }
  return { companies, lists };
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shopId, actor } = await requireShop(request);
  const { rows } = await withShop(shopId, actor, (q) =>
    q("select count(*)::int as n from companies"),
  );
  return { companyCount: Number(rows[0]!.n) };
};

type Target = { company: string; action: string; lines: string[] };
type ActionData = {
  error?: string;
  csvText?: string;
  header?: string[];
  columns?: [number, string][];
  companies?: { id: string; name: string }[];
  effectiveFrom?: string;
  targets?: Target[];
  skipped?: number;
  errorCsv?: string;
  expected?: string;
};

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionData> => {
  const { admin, shopId, actor } = await requireShop(request);
  const form = await request.formData();
  const csv = await readCsv(form);
  if (!csv.ok) return { error: csv.error };
  const effectiveFrom = String(form.get("effectiveFrom") ?? "");
  if (effectiveFrom && !validateList({ name: "x", effectiveFrom }).ok) {
    return { error: "Use a date like 2026-10-01 for the new lists, or leave it empty." };
  }
  const [header = []] = csv.rows;
  const skus = csv.rows.slice(1).map((r) => r[0] ?? "");
  const index = await skuIndex(
    async (query, variables) => (await admin.graphql(query, { variables })).json(),
    skus,
  );

  return withShop(shopId, actor, async (q): Promise<ActionData> => {
    const { companies, lists } = await companiesAndLists(q);
    const posted = form.has("mapped");
    const columns = posted
      ? new Map(
          header
            .map((_, i) => [i, String(form.get(`col-${i}`) ?? "")] as const)
            .filter(([i, id]) => i > 0 && id !== ""),
        )
      : guessCompanyColumns(header, companies);
    const base = {
      csvText: csv.text,
      header,
      columns: [...columns.entries()],
      companies: companies.map(({ id, name }) => ({ id, name })),
      effectiveFrom,
    };
    let m: ReturnType<typeof planMatrix>;
    try {
      m = planMatrix({ rows: csv.rows, columns, companies, lists, skuIndex: index });
    } catch (e) {
      return { ...base, error: (e as Error).message };
    }
    const expected = JSON.stringify(m.targets.map((t) => [t.companyId, t.action, t.plan.counts]));
    const targets = m.targets.map((t) => ({
      company: t.companyName,
      action:
        t.action === "use-own"
          ? `Updates its own list, ${t.listName}.`
          : t.action === "create"
            ? `Has no list yet — a new list will be created: ${t.listName}.`
            : `Shares a list with ${t.otherCompanies} other ${t.otherCompanies === 1 ? "company" : "companies"} — it moves to a new list, ${t.listName}, starting from the shared prices. The others stay where they are.`,
      lines: describePlan(t.plan, t.listName).slice(2),
    }));

    if (form.get("intent") === "apply") {
      if (String(form.get("expected")) !== expected) {
        return {
          ...base,
          targets,
          skipped: m.skipped.length,
          errorCsv: m.errorCsv,
          expected,
          error:
            "Your lists or store changed since the preview. Check the new preview and import again.",
        };
      }
      await applyMatrix(q, shopId, m.targets, effectiveFrom);
      throw redirect("/app/price-lists");
    }
    return { ...base, targets, skipped: m.skipped.length, errorCsv: m.errorCsv, expected };
  });
};

export default function ImportMatrix() {
  const { companyCount } = useLoaderData<typeof loader>();
  const data = useActionData<typeof action>();
  const busy = useNavigation().state === "submitting";
  const mapped = new Map(data?.columns ?? []);

  if (companyCount === 0) {
    return (
      <s-page heading="Import a company matrix">
        <s-section heading="No companies yet">
          <s-paragraph>
            A matrix file has one column per company. Adding companies is not built yet, so import
            into a single price list instead.
          </s-paragraph>
          <s-link href="/app/price-lists">Back to price lists</s-link>
        </s-section>
      </s-page>
    );
  }

  return (
    <s-page heading="Import a company matrix">
      <s-link slot="breadcrumb-actions" href="/app/price-lists">
        Price lists
      </s-link>
      {data?.error && (
        <s-banner tone="critical" heading="Not imported">
          {data.error}
        </s-banner>
      )}
      <s-section heading="1. File">
        <Form method="post" encType="multipart/form-data">
          <input type="hidden" name="intent" value="preview" />
          <s-stack direction="block" gap="base">
            <label>
              CSV: first column SKU, then one column per company, each cell that company's price
              <input type="file" name="file" accept=".csv,text/csv" required />
            </label>
            <s-button type="submit" {...(busy ? { loading: true } : {})}>
              Preview import
            </s-button>
          </s-stack>
        </Form>
      </s-section>

      {data?.header && data.csvText !== undefined && (
        <s-section heading="2. Match columns to companies">
          <Form method="post">
            <input type="hidden" name="intent" value="preview" />
            <input type="hidden" name="mapped" value="1" />
            <input type="hidden" name="csvText" value={data.csvText} />
            <s-stack direction="block" gap="base">
              {data.header.slice(1).map((h, j) => {
                const i = j + 1;
                return (
                  <s-select
                    key={i}
                    name={`col-${i}`}
                    label={h || `Column ${i + 1}`}
                    value={mapped.get(i) ?? ""}
                  >
                    <s-option value="">Ignore this column</s-option>
                    {(data.companies ?? []).map((c) => (
                      <s-option key={c.id} value={c.id}>
                        {c.name}
                      </s-option>
                    ))}
                  </s-select>
                );
              })}
              <s-text-field
                name="effectiveFrom"
                label="New lists go live on (optional)"
                placeholder="2026-10-01"
                details="Applies only to lists this import creates. Changes to existing lists apply immediately."
                defaultValue={data.effectiveFrom ?? ""}
              />
              <s-button type="submit">Preview again</s-button>
            </s-stack>
          </Form>
        </s-section>
      )}

      {data?.targets && data.csvText !== undefined && (
        <s-section heading="3. Check and import">
          <s-stack direction="block" gap="base">
            {data.targets.map((t) => (
              <s-box key={t.company} padding="base" borderWidth="base" borderRadius="base">
                <s-heading>{t.company}</s-heading>
                <s-text>{t.action}</s-text>
                {t.lines.map((line) => (
                  <s-paragraph key={line}>{line}</s-paragraph>
                ))}
              </s-box>
            ))}
            {(data.skipped ?? 0) > 0 && (
              <s-link
                href={`data:text/csv;charset=utf-8,${encodeURIComponent(data.errorCsv ?? "")}`}
                download="matrix-import-errors.csv"
              >
                {`Download the error file (${data.skipped} skipped)`}
              </s-link>
            )}
            <Form method="post">
              <input type="hidden" name="intent" value="apply" />
              <input type="hidden" name="mapped" value="1" />
              <input type="hidden" name="csvText" value={data.csvText} />
              <input type="hidden" name="effectiveFrom" value={data.effectiveFrom ?? ""} />
              <input type="hidden" name="expected" value={data.expected ?? ""} />
              {[...mapped.entries()].map(([i, id]) => (
                <input key={i} type="hidden" name={`col-${i}`} value={id} />
              ))}
              <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>
                {data.targets.length === 1
                  ? "Import for 1 company"
                  : `Import for ${data.targets.length} companies`}
              </s-button>
            </Form>
          </s-stack>
        </s-section>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
