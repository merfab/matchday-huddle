import { renderToStaticMarkup } from "react-dom/server";

import { expect, it } from "vitest";

import { JsonLd } from "./JsonLd";

it("keeps a name with a closing tag inside the script", () => {
  const data = { name: "</script><b>FC & Co</b>" };
  const html = renderToStaticMarkup(<JsonLd data={data} />);
  const [, json] = html.match(/^<script [^>]*>([^<]*)<\/script>$/) ?? [];
  expect(JSON.parse(json)).toEqual(data);
});
