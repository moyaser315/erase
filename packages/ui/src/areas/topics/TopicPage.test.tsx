import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { toast } from "../../components/index.ts";
import { resetAreaStores } from "../../state/area-store.ts";
import { installLayoutMocks } from "./jsdom-layout.ts";
import { CLUSTERS, ID, POSTS, aiProject, clusterProject, fakeAnalysis, mount } from "./test-data.tsx";

beforeAll(installLayoutMocks);
afterEach(() => {
  toast.dismiss();
  resetAreaStores();
});

const open = (path: string, project = aiProject()) => mount(project, fakeAnalysis(POSTS, [], []), path);
const rowIds = async () => (await screen.findAllByTestId("post-row")).map((r) => r.querySelector("[data-post-id]")?.getAttribute("data-post-id") ?? "");
const rowOf = (id: string) => screen.getAllByTestId("post-row").find((r) => r.querySelector(`[data-post-id="${id}"]`))!;

describe("topic page", () => {
  it("shows the numbers of the topic", () => {
    open("/topics/0");
    expect(screen.getByTestId("topic-name")).toHaveTextContent("Football");
    // One line: count and share, the months it spans, the busiest year, likes (40 + 3 + 1), focus fit.
    const stats = screen.getByTestId("topic-stats").textContent ?? "";
    expect(stats).toMatch(/^3 posts \(\d+% of all\) · Jan 2019/);
    expect(stats).toContain("busiest 2019 with 3");
    expect(stats).toContain("44 likes");
    expect(stats).toContain("0 of 3 fit your focus");
  });

  it("lists the topic's posts newest first; Arabic posts read right to left", async () => {
    open("/topics/0");
    expect(await rowIds()).toEqual([ID(3), ID(2), ID(1)]);
    expect(within(rowOf(ID(1))).getByTestId("post-text")).toHaveAttribute("dir", "rtl");
    expect(within(rowOf(ID(2))).getByTestId("post-text")).toHaveAttribute("dir", "auto");
  });

  it("sorts oldest first and most liked", async () => {
    const user = userEvent.setup();
    open("/topics/0");
    await user.selectOptions(screen.getByLabelText("Sort"), "Oldest first");
    await waitFor(async () => expect(await rowIds()).toEqual([ID(1), ID(2), ID(3)]));
    await user.selectOptions(screen.getByLabelText("Sort"), "Most liked");
    await waitFor(async () => expect(await rowIds()).toEqual([ID(1), ID(2), ID(3)]));
  });

  it("searches inside the topic with Arabic, Arabizi and mixed text", async () => {
    const user = userEvent.setup();
    open("/topics/0");
    const box = screen.getByRole("searchbox", { name: "Search in this topic" });
    await user.type(box, "الاهلي");
    await waitFor(async () => expect(await rowIds()).toEqual([ID(1)]));
    await user.clear(box);
    await user.type(box, "3ARABI");
    await waitFor(async () => expect(await rowIds()).toEqual([ID(2)]));
    await user.clear(box);
    await user.type(box, "exams لازم");
    await waitFor(async () => expect(await rowIds()).toEqual([ID(3)]));
    await user.clear(box);
    await user.type(box, "rust");
    expect(await screen.findByText("No post matches these filters")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(async () => expect(await rowIds()).toHaveLength(3));
  });

  it("filters by kind and by fit with your focus", async () => {
    const user = userEvent.setup();
    open("/topics/1");
    expect(await rowIds()).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Replies" }));
    await waitFor(async () => expect(await rowIds()).toEqual([ID(5)]));
    await user.click(screen.getByRole("button", { name: "Replies" }));
    await user.click(screen.getByRole("button", { name: "Reposts" }));
    await waitFor(async () => expect(await rowIds()).toEqual([ID(6)]));
    await user.click(screen.getByRole("button", { name: "Reposts" }));
    await user.click(screen.getByRole("button", { name: "Off topic" }));
    expect(await screen.findByText("No post matches these filters")).toBeInTheDocument();
  });

  it("marks the focused row with D and keeps it with K, for Arabic, Arabizi and mixed posts alike", async () => {
    const user = userEvent.setup();
    const { services } = open("/topics/0");
    for (const id of await rowIds()) {
      within(rowOf(id)).getByRole("button", { name: "Keep" }).focus();
      await user.keyboard("d");
      expect(rowOf(id)).toHaveAttribute("data-decision", "delete");
      expect(services.app.getState().project!.post_marks[id]).toBe("delete");
      await user.keyboard("k");
      expect(rowOf(id)).toHaveAttribute("data-decision", "keep");
    }
  });

  it("hides the focus filter when the topics have no AI fit data", async () => {
    mount(clusterProject(), CLUSTERS, "/topics/1");
    expect(await rowIds()).toHaveLength(3);
    expect(screen.queryByRole("group", { name: "Fits your focus" })).toBeNull();
    expect(screen.getByTestId("topic-stats")).not.toHaveTextContent("fit your focus");
  });

  it("deletes the whole topic, a single post can be kept, and both undo", async () => {
    const user = userEvent.setup();
    const { services } = open("/topics/1");
    await rowIds();
    await user.click(screen.getByRole("switch", { name: "Delete this topic" }));
    expect(services.app.getState().project!.llm_category_marks.Programming).toBe("delete");
    expect(screen.getByTestId("topic-deleting")).toHaveTextContent("Deleting all 3");
    for (const r of screen.getAllByTestId("post-row")) expect(r).toHaveAttribute("data-decision", "delete");
    await waitFor(() => expect(services.shell.getState().removal).toEqual({ selected: 3, total: 7 }));

    await user.click(within(rowOf(ID(4))).getByRole("button", { name: "Keep" }));
    expect(services.app.getState().project!.post_marks).toEqual({ [ID(4)]: "keep" });
    expect(rowOf(ID(4))).toHaveAttribute("data-own", "true");
    expect(screen.getByTestId("topic-deleting")).toHaveTextContent("Deleting 2 of 3");
    await waitFor(() => expect(services.shell.getState().removal).toEqual({ selected: 2, total: 7 }));

    await user.click(within(rowOf(ID(4))).getByRole("button", { name: "Follow the topic again" }));
    expect(services.app.getState().project!.post_marks).toEqual({});
    await waitFor(() => expect(services.shell.getState().removal).toEqual({ selected: 3, total: 7 }));

    services.app.getState().undo(); // reset
    services.app.getState().undo(); // keep
    services.app.getState().undo(); // topic delete
    expect(services.app.getState().project!.llm_category_marks).toEqual({});
    await waitFor(() => expect(services.shell.getState().removal).toEqual({ selected: 0, total: 7 }));
  });

  it("a post's own delete choice works in a topic that is kept", async () => {
    const user = userEvent.setup();
    const { services } = open("/topics/0");
    await rowIds();
    await user.click(within(rowOf(ID(2))).getByRole("button", { name: "Delete" }));
    expect(services.app.getState().project!.post_marks).toEqual({ [ID(2)]: "delete" });
    expect(await screen.findByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("says the topic is gone when its id no longer exists, with a way back", () => {
    open("/topics/9");
    expect(screen.getByText("That topic isn't here any more")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All topics" })).toHaveAttribute("href", "/topics");
  });

  it("renames the topic from its page and merging sends you back to the grid", async () => {
    const user = userEvent.setup();
    open("/topics/0");
    await user.click(screen.getByRole("button", { name: "More for Football" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const field = screen.getByLabelText("New name");
    await user.clear(field);
    await user.type(field, "Ahly{Enter}");
    await waitFor(() => expect(screen.getByTestId("topic-name")).toHaveTextContent("Ahly"));
    await user.click(screen.getByRole("button", { name: "More for Ahly" }));
    await user.click(await screen.findByRole("menuitem", { name: /Merge into/ }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Merge into"), "Programming (3 posts)");
    await user.click(within(dialog).getByRole("button", { name: "Merge" }));
    expect(await screen.findByRole("heading", { name: "Topics" })).toBeInTheDocument();
    expect(screen.getAllByTestId("topic-tile")).toHaveLength(2);
  });
});
