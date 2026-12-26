import type { CursorAnimation, CursorSkin, EffectKind, SignalZone } from "@/lib/room-signals";
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable("rooms", {
  code: text().primaryKey(),
  host: text().notNull(),
  version: integer().notNull(),
  state: text().notNull(),
  updatedAt: integer("updated_at").notNull(),
  activeAt: integer("active_at"),
  listed: integer({ mode: "boolean" }),
  boardGeneration: integer("board_generation").notNull().default(0),
  boardRevision: integer("board_revision").notNull().default(0),
  boardFullRevision: integer("board_full_revision").notNull().default(0),
}, (table) => [index("rooms_directory").on(table.listed, table.activeAt)]);

export const members = sqliteTable("members", {
  code: text().notNull().references(() => rooms.code, { onDelete: "cascade" }),
  token: text().notNull(),
  mediaToken: text("media_token"),
  directId: text("direct_id"),
  name: text().notNull(),
  seenAt: integer("seen_at").notNull(),
  drawingSeenAt: integer("drawing_seen_at"),
  cursorX: integer("cursor_x"),
  cursorY: integer("cursor_y"),
  cursorAt: integer("cursor_at"),
  cursorZone: text("cursor_zone").$type<SignalZone>(),
  cursorSeq: integer("cursor_seq"),
  cursorId: text("cursor_id"),
  cursorShared: integer("cursor_shared", { mode: "boolean" }),
  cursorSkin: text("cursor_skin").$type<CursorSkin>(),
  cursorImage: text("cursor_image"),
  cursorSize: integer("cursor_size"),
  cursorAnimation: text("cursor_animation").$type<CursorAnimation>(),
}, (table) => [
  primaryKey({ columns: [table.code, table.token] }),
  index("members_presence").on(table.code, table.seenAt),
]);

export const directSignals = sqliteTable("direct_signals", {
  id: integer().primaryKey({ autoIncrement: true }),
  code: text().notNull().references(() => rooms.code, { onDelete: "cascade" }),
  sender: text().notNull(),
  recipient: text().notNull(),
  clip: text().notNull(),
  type: text().$type<"offer" | "answer">().notNull(),
  sdp: text().notNull(),
  at: integer().notNull(),
}, (table) => [
  index("direct_signals_recipient").on(table.code, table.recipient, table.clip, table.id),
  index("direct_signals_age").on(table.at),
]);

export const films = sqliteTable("films", {
  id: text().primaryKey(),
  code: text().notNull().references(() => rooms.code, { onDelete: "cascade" }),
  owner: text().notNull(),
  title: text().notNull(),
  mime: text().notNull(),
  size: integer().notNull(),
  uploadId: text("upload_id").notNull(),
  expiresAt: integer("expires_at").notNull(),
  ready: integer({ mode: "boolean" }).notNull().default(false),
}, (table) => [index("films_expiry").on(table.expiresAt), index("films_room").on(table.code, table.expiresAt)]);


export const effects = sqliteTable("room_effects", {
  id: text().primaryKey(),
  code: text().notNull().references(() => rooms.code, { onDelete: "cascade" }),
  at: integer().notNull(),
  kind: text().$type<EffectKind>().notNull(),
  kinds: text(),
  copies: integer(),
  spread: integer(),
  image: text(),
  zone: text().$type<SignalZone>().notNull(),
  x: integer().notNull(),
  y: integer().notNull(),
}, (table) => [index("room_effects_recent").on(table.code, table.at)]);

export const effectImages = sqliteTable("room_effect_images", {
  id: text().primaryKey(),
  code: text().notNull().references(() => rooms.code, { onDelete: "cascade" }),
  owner: text().notNull(),
  expiresAt: integer("expires_at").notNull(),
}, (table) => [
  index("room_effect_images_owner").on(table.code, table.owner),
  index("room_effect_images_expiry").on(table.expiresAt),
]);

export const boardItems = sqliteTable("room_board_items", {
  code: text().notNull().references(() => rooms.code, { onDelete: "cascade" }),
  id: text().notNull(),
  kind: text().$type<"stroke" | "erase" | "image" | "video" | "undone">().notNull(),
  createdAt: integer("created_at").notNull(),
  data: text().notNull(),
  image: text(),
  writer: text(),
  revision: integer().notNull().default(0),
}, (table) => [
  primaryKey({ columns: [table.code, table.id] }),
  index("room_board_items_kind").on(table.code, table.kind),
  index("room_board_items_revision").on(table.code, table.revision),
]);

export const boardAssets = sqliteTable("room_board_assets", {
  id: text().primaryKey(),
  code: text().notNull().references(() => rooms.code, { onDelete: "cascade" }),
  owner: text().notNull(),
  mime: text().notNull(),
  size: integer().notNull(),
  uploadId: text("upload_id").notNull(),
  expiresAt: integer("expires_at"),
  status: text().$type<"pending" | "ready" | "deleting">().notNull(),
}, (table) => [
  index("room_board_assets_room").on(table.code, table.status),
  index("room_board_assets_expiry").on(table.status, table.expiresAt),
]);

export const boardVideoViews = sqliteTable("room_board_video_views", {
  assetId: text("asset_id").notNull().references(() => boardAssets.id, { onDelete: "cascade" }),
  token: text().notNull(),
}, (table) => [
  primaryKey({ columns: [table.assetId, table.token] }),
]);

export const drawingGames = sqliteTable("room_drawing_games", {
  code: text().primaryKey().references(() => rooms.code, { onDelete: "cascade" }),
  revision: integer().notNull(),
  state: text(),
});
