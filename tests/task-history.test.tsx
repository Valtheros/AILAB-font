import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { ReactNode } from "react";
import TasksPage from "@/app/tasks/page";
import { LanguageProvider } from "@/components/language-provider";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/components/MainLayout", () => ({ MainLayout: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/tasks/compare-runs-dialog", () => ({
  CompareRunsDialog: ({ open, runIds }: { open: boolean; runIds: string[] }) => open ? <p>{runIds.join(",")}</p> : null,
}));
vi.mock("@/lib/api", () => ({ apiBaseUrl: () => "" }));

const task = (name: string, status = "completed", datasetName = "roads") => ({
  id: name, displayName: name, status, datasetName, modelName: "yolo11n",
  taskType: "object_detection", runSlug: status === "completed" ? name : null, epochs: 1,
});
const success = () => Response.json({ status: "success" });
async function show(tasks: ReturnType<typeof task>[], language: "en" | "th" = "en") {
  const api = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ tasks }));
  vi.stubGlobal("fetch", api);
  render(<LanguageProvider defaultLanguage={language}><TasksPage /></LanguageProvider>);
  await screen.findByText(tasks[0].displayName);
  return api;
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const check = (name: string) => fireEvent.click(screen.getByRole("checkbox", { name }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

test("select all only deletes filtered history after explicit confirmation", async () => {
  const api = await show([task("Alpha"), task("B"), task("Alpha draft", "draft"), task("Alpha live", "running"), task("Alpha failed", "failed")]);
  check("Select B");
  expect((screen.getByRole("checkbox", { name: "Select all" }) as HTMLInputElement).indeterminate).toBe(true);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "alpha" } });
  check("Select all matches");
  click("Delete selected");
  const dialog = within(screen.getByRole("alertdialog"));
  expect(dialog.getAllByRole("listitem")).toHaveLength(2);
  expect(dialog.getByText("Alpha failed")).toBeTruthy();
  click("Cancel");
  expect(api).toHaveBeenCalledTimes(1);
  api.mockResolvedValueOnce(success()).mockResolvedValueOnce(success());
  click("Delete selected");
  click("Delete (2)");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(api.mock.calls.slice(1).map(([path, init]) => [path, init?.method])).toEqual([
    ["/api/tasks/Alpha", "DELETE"], ["/api/tasks/Alpha%20failed", "DELETE"],
  ]);
  expect(push).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
  expect(screen.getByText("B")).toBeTruthy();
  expect(screen.getByText("Alpha live")).toBeTruthy();
  expect(screen.getByText("Alpha draft")).toBeTruthy();
  expect(screen.queryByText("Alpha failed")).toBeNull();
});

test("compare still requires 2-4 completed runs on one dataset, deletion does not", async () => {
  await show([task("a"), task("b"), task("c"), task("d"), task("e"), task("f", "failed"), task("g", "completed", "other")]);
  const compare = screen.getByRole("button", { name: "Compare" }) as HTMLButtonElement;
  check("Select all");
  expect(compare.disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Delete selected" }) as HTMLButtonElement).disabled).toBe(false);
  check("Select all");
  for (const name of ["a", "b", "f"]) check(`Select ${name}`);
  expect(compare.disabled).toBe(true);
  check("Select f");
  check("Select g");
  expect(compare.disabled).toBe(true);
  check("Select g");
  expect(compare.disabled).toBe(false);
  click("Compare");
  expect(screen.getByText("a,b")).toBeTruthy();
});

test("protected tasks stay selected with a reason and only successful deletes disappear", async () => {
  const api = await show([task("a"), task("b"), task("c", "cancelled")], "th");
  api.mockResolvedValueOnce(success())
    .mockResolvedValueOnce(Response.json({ code: "MODEL_API_ENABLED" }, { status: 409 }))
    .mockResolvedValueOnce(success());
  check("เลือกทั้งหมด");
  click("ลบที่เลือก");
  click("ลบ (3)");
  await screen.findByText("ลบแล้ว 2 จาก 3 รายการ");
  expect(screen.getByText(/ปิด API/)).toBeTruthy();
  click("ปิด");
  expect(screen.queryByText("a")).toBeNull();
  expect((screen.getByRole("checkbox", { name: "เลือก b" }) as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByText("c")).toBeNull();
});

test("network interruption stops the batch; individual delete remains independent", async () => {
  const api = await show([task("a"), task("b")]);
  api.mockRejectedValueOnce(new TypeError("offline"));
  check("Select all");
  click("Delete selected");
  click("Delete (2)");
  await screen.findByText("Deleted 0 of 2 tasks");
  expect(api).toHaveBeenCalledTimes(2);
  click("Close");
  api.mockResolvedValueOnce(success());
  click("Delete b");
  click("Delete");
  await waitFor(() => expect(screen.queryByText("b")).toBeNull());
  expect(api.mock.calls[2][0]).toBe("/api/tasks/b");
  expect(screen.getByText("a")).toBeTruthy();
});
