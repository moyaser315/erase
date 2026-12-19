import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { toast } from "../../components/index.ts";
import { resetAreaStores } from "../../state/area-store.ts";
import { installLayoutMocks } from "./jsdom-layout.ts";
import { ID, CLUSTERS, POSTS, aiProject, clusterProject, fakeAnalysis, mount } from "./test-data.tsx";

beforeAll(installLayoutMocks);

afterEach(() => {
  toast.dismiss();
  resetAreaStores();
});

const tiles = () => screen.getAllByTestId("topic-tile");
const tileOf = (name: string) => tiles().find((t) => t.getAttribute("data-topic-name") === name)!;
const removal = (services: ReturnType<typeof mount>["services"]) => services.shell.getState().removal;

describe("topic grid", () => {
  it("shows a tile per topic with numbers, built-ins last, and says AI wrote them", () => {
    mount(aiProject(), fakeAnalysis(POSTS, [], []));
    expect(tiles().map((t) => t.getAttribute("data-topic-name"))).toEqual(["Football", "Programming", "No topic"]);
    const football = tileOf("Football");
    expect(within(football).getByText("3 posts")).toBeInTheDocument();
    expect(within(football).getByText("2019")).toBeInTheDocument();
    expect(within(football).getByText("Matches and clubs")).toBeInTheDocument();
    expect(within(football).getByRole("img", { name: /posts per year, 2019: 3/ })).toBeInTheDocument();
    expect(screen.getByTestId("topic-source")).toHaveTextContent("Topics written by AI");
  });

  it("falls back to starter topics and says an AI will change them", () => {
    mount(clusterProject(), CLUSTERS);
    expect(screen.getByTestId("topic-source")).toHaveTextContent("Starter topics");
    expect(screen.getByText(/set up an AI/)).toBeInTheDocument();
    expect(tileOf("rust · tooling")).toBeDefined();
  });

  it("asks the user to wait while posts are being read", () => {
    mount(aiProject(), null as never);
    expect(screen.getByText("Reading your posts…")).toBeInTheDocument();
  });

  it("the delete switch marks the topic, updates the sidebar counter, and Undo restores it", async () => {
    const user = userEvent.setup();
    const { services } = mount(aiProject(), fakeAnalysis(POSTS, [], []));
    await waitFor(() => expect(removal(services)).toEqual({ selected: 0, total: 7 }));
    await user.click(within(tileOf("Programming")).getByRole("switch", { name: /Delete all posts in Programming/ }));
    expect(services.app.getState().project!.llm_category_marks).toEqual({ Programming: "delete" });
    expect(within(tileOf("Programming")).getByTestId("topic-status")).toHaveTextContent("Deleting all 3");
    await waitFor(() => expect(removal(services)).toEqual({ selected: 3, total: 7 }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(services.app.getState().project!.llm_category_marks).toEqual({});
    await waitFor(() => expect(removal(services)).toEqual({ selected: 0, total: 7 }));
  });

  it("shows how many posts are deleted when you chose some yourself", () => {
    const p = aiProject();
    p.llm_category_marks.Programming = "delete";
    p.post_marks[ID(4)] = "keep";
    mount(p, fakeAnalysis(POSTS, [], []));
    expect(within(tileOf("Programming")).getByTestId("topic-status")).toHaveTextContent("Deleting 2 of 3");
  });

  it("moves between tiles with the arrow keys", async () => {
    const user = userEvent.setup();
    mount(aiProject(), fakeAnalysis(POSTS, [], []));
    const links = [...document.querySelectorAll<HTMLElement>("[data-tile-link]")];
    links[0]!.focus();
    await user.keyboard("{ArrowRight}");
    expect(links[1]).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(links[0]).toHaveFocus();
  });

  it("/ jumps to the search box", async () => {
    const user = userEvent.setup();
    mount(aiProject(), fakeAnalysis(POSTS, [], []));
    await user.keyboard("/");
    expect(screen.getByRole("searchbox", { name: "Search every post" })).toHaveFocus();
  });
});

describe("search every post", () => {
  const search = async (text: string) => {
    const user = userEvent.setup();
    await user.type(screen.getByRole("searchbox", { name: "Search every post" }), text);
  };
  const resultIds = async () => (await screen.findAllByTestId("post-row")).map((r) => r.querySelector("[data-post-id]")!.getAttribute("data-post-id"));

  it("الاهلي finds the post with الأهلي and #الأهلي", async () => {
    mount(aiProject(), fakeAnalysis(POSTS, [], []));
    await search("الاهلي");
    await waitFor(() => expect(screen.getByTestId("search-count")).toHaveTextContent("1 post match"));
    expect(await resultIds()).toEqual([ID(1)]);
    expect(screen.getByTestId("post-category")).toHaveTextContent("Football");
  });

  it("finds Arabizi in any letter case", async () => {
    mount(aiProject(), fakeAnalysis(POSTS, [], []));
    await search("3ARABI");
    expect(await resultIds()).toEqual([ID(2)]);
  });

  it("finds mixed Arabic and English text", async () => {
    mount(aiProject(), fakeAnalysis(POSTS, [], []));
    await search("exams لازم");
    expect(await resultIds()).toEqual([ID(3)]);
  });

  it("says so when nothing matches, and Escape brings the topics back", async () => {
    const user = userEvent.setup();
    mount(aiProject(), fakeAnalysis(POSTS, [], []));
    await search("zzzz");
    expect(await screen.findByText("No post matches that search")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(tiles()).toHaveLength(3));
  });
});

describe("rename", () => {
  const startRename = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(within(tileOf(name)).getByRole("button", { name: `More for ${name}` }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
  };

  it("shows the rule in plain words and rejects bad names", async () => {
    const user = userEvent.setup();
    const { services } = mount(aiProject(), fakeAnalysis(POSTS, [], []));
    await startRename(user, "Football");
    expect(screen.getByText(/Up to 60 characters on one line/)).toBeInTheDocument();
    const field = screen.getByLabelText("New name");
    await user.clear(field);
    await user.click(field);
    await user.paste("Bad [name]");
    expect(await screen.findByRole("alert")).toHaveTextContent("can't use");
    expect(screen.getByRole("button", { name: "Save name" })).toBeDisabled();
    await user.clear(field);
    await user.type(field, "programming");
    expect(await screen.findByRole("alert")).toHaveTextContent("Another topic already has that name");
    expect(services.app.getState().project!.taxonomy!.categories[0]!.name).toBe("Football");
  });

  it("saves an Arabic name everywhere, and Undo brings the old one back", async () => {
    const user = userEvent.setup();
    const { services } = mount(aiProject(), fakeAnalysis(POSTS, [], []));
    await startRename(user, "Football");
    const field = screen.getByLabelText("New name");
    await user.clear(field);
    await user.type(field, "الأهلي والكورة{Enter}");
    await waitFor(() => expect(tileOf("الأهلي والكورة")).toBeDefined());
    const project = services.app.getState().project!;
    expect(project.labels[ID(1)]!.categories).toEqual(["الأهلي والكورة"]);
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(services.app.getState().project!.taxonomy!.categories[0]!.name).toBe("Football");
    expect(services.app.getState().project!.labels[ID(1)]!.categories).toEqual(["Football"]);
    await waitFor(() => expect(tileOf("Football")).toBeDefined());
  });

  it("renames a basic topic too", async () => {
    const user = userEvent.setup();
    const { services } = mount(clusterProject(), CLUSTERS);
    await startRename(user, "rust · tooling");
    const field = screen.getByLabelText("New name");
    await user.clear(field);
    await user.type(field, "7aga tania{Enter}");
    await waitFor(() => expect(tileOf("7aga tania")).toBeDefined());
    expect(services.app.getState().project!.renames).toEqual({ "1": "7aga tania" });
  });
});

describe("merge and hide", () => {
  it("merges from the menu, moves the posts, and Undo splits them again", async () => {
    const user = userEvent.setup();
    const { services } = mount(aiProject(), fakeAnalysis(POSTS, [], []));
    await user.click(within(tileOf("Football")).getByRole("button", { name: "More for Football" }));
    await user.click(await screen.findByRole("menuitem", { name: /Merge into/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Merge" })).toBeDisabled();
    await user.selectOptions(within(dialog).getByLabelText("Merge into"), "Programming (3 posts)");
    await user.click(within(dialog).getByRole("button", { name: "Merge" }));
    await waitFor(() => expect(tiles().map((t) => t.getAttribute("data-topic-name"))).toEqual(["Programming", "No topic"]));
    expect(within(tileOf("Programming")).getByText("6 posts")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(tiles()).toHaveLength(3));
    expect(services.app.getState().project!.labels[ID(1)]!.categories).toEqual(["Football"]);
  });

  it("merges by dragging one tile onto another, after a confirmation", async () => {
    const user = userEvent.setup();
    mount(clusterProject(), CLUSTERS);
    const source = tileOf("rust · tooling");
    const target = tileOf("الأهلي · match · exams");
    const data = { setData: () => undefined, getData: () => "", effectAllowed: "" };
    fireEvent.dragStart(source, { dataTransfer: data });
    fireEvent.dragOver(target, { dataTransfer: data });
    fireEvent.drop(target, { dataTransfer: data });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Merge into")).toHaveValue("0");
    await user.click(within(dialog).getByRole("button", { name: "Merge" }));
    await waitFor(() => expect(tiles()).toHaveLength(2));
    expect(within(tileOf("الأهلي · match · exams")).getByText("6 posts")).toBeInTheDocument();
  });

  it("built-in topics can't be renamed, merged, hidden or dragged", () => {
    mount(aiProject(), fakeAnalysis(POSTS, [], []));
    const builtin = tileOf("No topic");
    expect(within(builtin).queryByRole("button", { name: /More for/ })).toBeNull();
    expect(builtin).toHaveAttribute("draggable", "false");
  });

  it("hides a topic after a confirmation; its posts become Unlabeled; Undo restores it", async () => {
    const user = userEvent.setup();
    const { services } = mount(aiProject(), fakeAnalysis(POSTS, [], []));
    await user.click(within(tileOf("Football")).getByRole("button", { name: "More for Football" }));
    await user.click(await screen.findByRole("menuitem", { name: "Hide topic" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText(/Nothing is deleted/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole("button", { name: "Hide topic" }));
    await waitFor(() => expect(tileOf("Unlabeled")).toBeDefined());
    expect(within(tileOf("Unlabeled")).queryByRole("switch")).toBeNull();
    expect(within(tileOf("Unlabeled")).getByText("Waiting for AI labels")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(tileOf("Football")).toBeDefined());
    expect(Object.keys(services.app.getState().project!.labels)).toHaveLength(7);
  });
});
