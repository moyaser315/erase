import type { Origin } from "@erase/core";

/** Origins the app may reach for X: the API and the sign-in pages. */
export const X_ORIGINS: readonly Origin[] = ["https://api.x.com"];

/** Hosts the app may open in the user's browser for X (links to posts, profiles, help and developer pages). */
export const X_HOSTS: readonly string[] = ["x.com", "www.x.com", "help.x.com", "developer.x.com", "console.x.com", "docs.x.com"];
