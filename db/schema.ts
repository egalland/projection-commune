import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable("rooms", {
  code: text().primaryKey(),
  host: text().notNull(),
  version: integer().notNull(),
  state: text().notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const members = sqliteTable("members", {
  code: text().notNull().references(() => rooms.code, { onDelete: "cascade" }),
  token: text().notNull(),
  name: text().notNull(),
  seenAt: integer("seen_at").notNull(),
  cursorX: integer("cursor_x"),
  cursorY: integer("cursor_y"),
  cursorAt: integer("cursor_at"),
}, (table) => [
  primaryKey({ columns: [table.code, table.token] }),
  index("members_presence").on(table.code, table.seenAt),
]);
