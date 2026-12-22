// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { boundary } from "@shopify/shopify-app-react-router/server";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, redirect, useActionData, useLoaderData, useNavigation } from "react-router";
import { withShop } from "../db.server";
import { applyPlan } from "../import/apply.server";
import { describePlan } from "../import/describe";
import { mappingFrom, readCsv } from "../import/form.server";
import {
  type Mapping,
  type Mode,
  type Plan,
  TARGETS,
  guessMapping,
  planImport,
} from "../import/plan";
import { skuIndex } from "../import/sku-index.server";
import { getPriceList } from "../price-lists.server";
import { requireShop } from "../session.server";

const LABELS: Record<(typeof TARGETS)[number], string> = {
  sku: "SKU (required)",
  price: "Fixed price ₹",
  pct: "% off base",
  minQty: "Minimum quantity",
  increment: "Pack size",
};

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { shopId, actor } = await requireShop(request);
  const list = await withShop(shopId, actor, (q) => getPriceList(q, params.id!));
  if (!list) throw new Response("Price list not found", { status: 404 });
  return { list: { id: list.id, name: list.name, variants: list.entries.length } };
};

type ActionData = {
  error?: string;
  csvText?: string;
  header?: string[];
  mapping?: Mapping;
  mode?: Mode;
  summary?: string[];
  counts?: Plan["counts"];
  errorCsv?: string;
};

export const action = async ({ request, params }: ActionFunctionArgs): Promise<ActionData> => {
  const { admin, shopId, actor } = await requireShop(request);
  const form = await request.formData();
  const csv = await readCsv(form);
  if (!csv.ok) return { error: csv.error };
  const [header = []] = csv.rows;
  const mapping: Mapping = mappingFrom(form) ?? guessMapping(header);
  const mode: Mode = form.get("mode") === "replace" ? "replace" : "merge";
  const skus = csv.rows
    .slice(1)
    .map((r) => (mapping.sku === undefined ? "" : (r[mapping.sku] ?? "")));
  const index = await skuIndex(
    async (query, variables) => (await admin.graphql(query, { variables })).json(),
    skus,
  );

  return withShop(shopId, actor, async (q): Promise<ActionData> => {
    const list = await getPriceList(q, params.id!);
    if (!list) throw new Response("Price list not found", { status: 404 });
    let plan: ReturnType<typeof planImport>;
    try {
      plan = planImport({ rows: csv.rows, mapping, skuIndex: index, current: list.entries, mode });
    } catch (e) {
      return { error: (e as Error).message, csvText: csv.text, header, mapping, mode };
    }

    if (form.get("intent") === "apply") {
      // Re-planned from the same file: refuse if anything moved since the merchant saw the preview.
      if (String(form.get("expected")) !== JSON.stringify(plan.counts)) {
        return {
          error:
            "The list or your store changed since the preview. Check the new preview and import again.",
          csvText: csv.text,
          header,
          mapping,
          mode,
          summary: describePlan(plan, list.name),
          counts: plan.counts,
          errorCsv: plan.errorCsv,
        };
      }
      await applyPlan(q, shopId, list.id, plan);
      throw redirect(`/app/price-lists/${list.id}`);
    }

    return {
      csvText: csv.text,
      header,
      mapping,
      mode,
      summary: describePlan(plan, list.name),
      counts: plan.counts,
      errorCsv: plan.errorCsv,
    };
  });
};

export default function ImportIntoList() {
  const { list } = useLoaderData<typeof loader>();
  const data = useActionData<typeof action>();
  const busy = useNavigation().state === "submitting";
  const preview =
    data?.summary && data.counts && data.csvText !== undefined
      ? { ...data, summary: data.summary, counts: data.counts, csvText: data.csvText }
      : null;
  const header = data?.header ?? [];
  const mapping = data?.mapping ?? {};

  return (
    <s-page heading={`Import into ${list.name}`}>
      <s-link slot="breadcrumb-actions" href={`/app/price-lists/${list.id}`}>
        {list.name}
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
              CSV file (a header row, then one row per variant)
              <input type="file" name="file" accept=".csv,text/csv" required />
            </label>
            <s-paragraph>
              Any headers work — you map them in the next step. This list is live: changes apply as
              soon as you import.
            </s-paragraph>
            <s-button type="submit" {...(busy ? { loading: true } : {})}>
              Preview import
            </s-button>
          </s-stack>
        </Form>
      </s-section>

      {header.length > 0 && data?.csvText !== undefined && (
        <s-section heading="2. Columns and mode">
          <Form method="post">
            <input type="hidden" name="intent" value="preview" />
            <input type="hidden" name="csvText" value={data.csvText} />
            <s-stack direction="block" gap="base">
              <s-stack direction="inline" gap="base">
                {TARGETS.map((t) => (
                  <s-select
                    key={t}
                    name={`map-${t}`}
                    label={LABELS[t]}
                    value={String(mapping[t] ?? "")}
                  >
                    <s-option value="">Not in file</s-option>
                    {header.map((h, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: the column position is the option's identity; headers can repeat
                      <s-option key={`${t}-${i}`} value={String(i)}>
                        {h || `Column ${i + 1}`}
                      </s-option>
                    ))}
                  </s-select>
                ))}
              </s-stack>
              <s-select name="mode" label="How to apply" value={data.mode ?? "merge"}>
                <s-option value="merge">Merge — keep rows that are not in the file</s-option>
                <s-option value="replace">Replace — remove rows that are not in the file</s-option>
              </s-select>
              <s-paragraph>
                Merge keeps what's not in your file; replace deletes it. Use merge unless this file
                is the complete, current list.
              </s-paragraph>
              <s-button type="submit">Preview again</s-button>
            </s-stack>
          </Form>
        </s-section>
      )}

      {preview && (
        <s-section heading="3. Check and import">
          <s-stack direction="block" gap="small">
            {preview.summary.map((line) => (
              <s-text key={line}>{line}</s-text>
            ))}
          </s-stack>
          {preview.counts.skipped > 0 && (
            <s-link
              href={`data:text/csv;charset=utf-8,${encodeURIComponent(preview.errorCsv ?? "")}`}
              download="import-errors.csv"
            >
              Download the error file
            </s-link>
          )}
          <Form method="post">
            <input type="hidden" name="intent" value="apply" />
            <input type="hidden" name="csvText" value={preview.csvText} />
            <input type="hidden" name="mode" value={preview.mode ?? "merge"} />
            <input type="hidden" name="expected" value={JSON.stringify(preview.counts)} />
            {TARGETS.map((t) => (
              <input key={t} type="hidden" name={`map-${t}`} value={String(mapping[t] ?? "")} />
            ))}
            <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>
              {preview.mode === "replace" ? "Replace list" : "Import"}
            </s-button>
          </Form>
        </s-section>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
