/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  await knex.schema.alterTable("short_urls", (t) => {
    t.string("title", 120).nullable();
    t.boolean("is_active").notNullable().defaultTo(true).index();
  });

  if (!(await knex.schema.hasTable("click_events"))) {
    await knex.schema.createTable("click_events", (t) => {
      t.uuid("id", { primaryKey: true }).defaultTo(knex.fn.uuid());
      t.uuid("short_url_id")
        .notNullable()
        .references("id")
        .inTable("short_urls")
        .onDelete("CASCADE")
        .index();
      t.timestamp("clicked_at", { useTz: true }).notNullable().defaultTo(knex.fn.now()).index();
      t.string("referrer", 255).notNullable().defaultTo("Direct");
      t.string("device_type", 32).notNullable().defaultTo("Desktop");
      t.string("browser", 64).notNullable().defaultTo("Other");
      t.string("ip_hash", 64).notNullable().index();
    });
  }
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  await knex.schema.dropTableIfExists("click_events");
  await knex.schema.alterTable("short_urls", (t) => {
    t.dropColumn("is_active");
    t.dropColumn("title");
  });
};
