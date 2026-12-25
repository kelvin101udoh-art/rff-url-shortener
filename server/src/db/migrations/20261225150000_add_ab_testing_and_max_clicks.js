/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  await knex.schema.alterTable("short_urls", (t) => {
    t.integer("max_clicks").nullable();
    t.text("ab_original_url").nullable();
    t.text("ab_destination_url").nullable();
    t.integer("ab_split_percent").notNullable().defaultTo(50);
  });

  await knex.schema.alterTable("click_events", (t) => {
    t.string("variant", 1).notNullable().defaultTo("A");
  });
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  await knex.schema.alterTable("click_events", (t) => {
    t.dropColumn("variant");
  });
  await knex.schema.alterTable("short_urls", (t) => {
    t.dropColumn("ab_split_percent");
    t.dropColumn("ab_destination_url");
    t.dropColumn("ab_original_url");
    t.dropColumn("max_clicks");
  });
};
