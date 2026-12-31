import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import appCss from "../../index.css?inline";
import { SqlResultGrid } from "./SqlResultGrid";
import sqlCss from "./sql.css?inline";

it("keeps the table page selector clear of both paging buttons in a narrow panel", async () => {
  const changePage = vi.fn();
  const changeSize = vi.fn();
  await using screen = await render(
    <div style={{ width: 314, height: 380 }}>
      <style>{appCss + sqlCss}</style>
      <SqlResultGrid
        mode="table"
        driver="postgres"
        columns={[{ name: "id", dataType: "int" }]}
        rows={[[101]]}
        pageSize={100}
        offset={100}
        hasMore
        readOnly
        onPageChange={changePage}
        onPageSizeChange={changeSize}
      />
    </div>,
  );
  const selector = screen.getByRole("combobox", { name: "Rows per page" });
  const prev = screen.getByRole("button", { name: "Prev", exact: true });
  const next = screen.getByRole("button", { name: "Next", exact: true });
  const bounds = selector.element().getBoundingClientRect();
  expect(bounds.right).toBeLessThan(prev.element().getBoundingClientRect().left);
  expect(next.element().getBoundingClientRect().right).toBeLessThanOrEqual(
    screen.container.firstElementChild!.getBoundingClientRect().right,
  );
  await prev.click();
  expect(changePage).toHaveBeenCalledWith(0);
  await next.click();
  expect(changePage).toHaveBeenCalledWith(200);
  await selector.click();
  await page.getByRole("option", { name: "500 / page" }).click();
  expect(changeSize).toHaveBeenCalledWith(500);
});
