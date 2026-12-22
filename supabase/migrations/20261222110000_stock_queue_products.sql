-- Stock status for materials and colours, the print queue, products and prices in admin,
-- and customers' confirmation that they may have a file printed. Additive: the live site keeps
-- working before and after this runs.

-- 1. Stock status. On order can still be bought, with a longer wait. Unavailable can't be bought.
-- The wait is capped at 20 days so 7 days to print plus the wait stays inside 30 days.
alter table public.shop_materials
  add column if not exists status text not null default 'available' check (status in ('available', 'on_order', 'unavailable')),
  add column if not exists extra_days integer not null default 7 check (extra_days between 1 and 20);
alter table public.shop_colours
  add column if not exists status text not null default 'available' check (status in ('available', 'on_order', 'unavailable')),
  add column if not exists extra_days integer not null default 7 check (extra_days between 1 and 20);

-- 2. Orders remember the dispatch time the customer was shown, and which lines are printed.
alter table public.shop_orders
  add column if not exists dispatch_days integer not null default 7 check (dispatch_days between 1 and 30),
  add column if not exists made jsonb not null default '[]';

-- 3. Rights in files customers send.
alter table public.custom_requests
  add column if not exists rights_confirmed_at timestamptz,
  add column if not exists file_source text check (file_source is null or length(file_source) <= 300);

-- 4. Products and prices. Once this table has rows it is the price list; shop/catalog.json is the fallback.
create table if not exists public.shop_products (
  id text primary key check (id ~ '^[a-z0-9_-]{1,60}$'),
  studio text not null check (studio in ('print', 'grow')),
  category text not null check (length(category) between 1 and 40),
  name text not null check (length(name) between 1 and 80),
  description text check (length(description) <= 400),
  size text check (length(size) <= 60),
  price_pence integer not null check (price_pence between 50 and 100000),
  was_pence integer check (was_pence is null or was_pence > price_pence),
  pack text check (length(pack) <= 60),
  photo text check (photo is null or photo ~ '^https://'),
  shown boolean not null default true,
  sort integer not null default 0,
  updated_at timestamptz not null default now()
);
create table if not exists public.shop_pot_styles (
  id text primary key check (id ~ '^[a-z0-9-]{1,30}$'),
  name text not null check (length(name) between 1 and 40),
  extra_pence integer not null default 0 check (extra_pence between 0 and 5000), -- added per pot of this shape
  shown boolean not null default true,
  sort integer not null default 0
);
alter table public.shop_products enable row level security;
alter table public.shop_pot_styles enable row level security;
create policy "Shown products are public" on public.shop_products for select to anon, authenticated using (shown);
create policy "Shown pot shapes are public" on public.shop_pot_styles for select to anon, authenticated using (shown);
create policy "Admins manage products" on public.shop_products for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins manage pot shapes" on public.shop_pot_styles for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
grant select on public.shop_products, public.shop_pot_styles to anon;
grant select, insert, update, delete on public.shop_products, public.shop_pot_styles to authenticated;

insert into public.shop_products (id, studio, category, name, description, size, price_pence, was_pence, pack, sort) values
  ('socket_rail_quarter_inch_x10', 'print', 'workshop', 'Socket rail, 1/4 inch', 'Holds 10 sockets with a 1/4 inch drive.', '194 × 24 × 13 mm', 699, null, null, 1),
  ('socket_rail_three_eighth_inch_x8', 'print', 'workshop', 'Socket rail, 3/8 inch', 'Holds 8 sockets with a 3/8 inch drive.', '212 × 30 × 15 mm', 799, null, null, 2),
  ('socket_rail_half_inch_x6', 'print', 'workshop', 'Socket rail, 1/2 inch', 'Holds 6 sockets with a 1/2 inch drive.', '202 × 38 × 18 mm', 899, null, null, 3),
  ('bit_block_12', 'print', 'workshop', 'Bit block, 12', 'Desk block for 12 screwdriver bits.', '82 × 30 × 14 mm', 499, null, null, 4),
  ('bit_block_24', 'print', 'workshop', 'Bit block, 24', 'Desk block for 24 screwdriver bits.', '108 × 43 × 14 mm', 699, null, null, 5),
  ('bit_rail_10_wall_mount', 'print', 'workshop', 'Bit rail, 10', 'A row of 10 screwdriver bits that screws to the wall.', '152 × 16 × 14 mm', 499, null, null, 6),
  ('drill_bit_stand_1_to_10mm', 'print', 'workshop', 'Drill bit stand', 'Ten drill bits from 1 to 10 mm, stepped by size.', '103 × 22 × 38 mm', 599, null, null, 7),
  ('hex_key_stand_1p5_to_10mm', 'print', 'workshop', 'Hex key stand', 'Nine hex keys from 1.5 to 10 mm.', '93 × 22 × 34 mm', 599, null, null, 8),
  ('spanner_rack_8', 'print', 'workshop', 'Spanner rack', 'Stands 8 spanners on edge, small to large.', '134 × 35 × 28 mm', 799, null, null, 9),
  ('screwdriver_rack_6', 'print', 'workshop', 'Screwdriver rack', 'Wall rack with open slots for 6 screwdrivers.', '180 × 45 × 44 mm', 899, null, null, 10),
  ('tool_clip_25mm_screw_mount', 'print', 'workshop', 'Tool clip, 25 mm', 'Springy wall clip for a broom, mop or garden tool.', '44 × 20 × 30 mm', 499, null, 'Pack of 4', 11),
  ('extension_lead_hanger', 'print', 'garage', 'Extension lead hanger', 'A deep hook for a coiled extension lead or rope.', '40 × 90 × 110 mm', 799, null, null, 12),
  ('tape_roll_hanger', 'print', 'garage', 'Tape roll hanger', 'A long arm that holds rolls of tape side by side.', '25 × 110 × 80 mm', 699, null, null, 13),
  ('spray_can_holder_3', 'print', 'garage', 'Spray can holder', 'Wall shelf with a cup for each of three aerosol cans.', '225 × 76 × 95 mm', 1299, null, null, 14),
  ('drill_holder', 'print', 'garage', 'Drill holder', 'A cordless drill hangs by its body with the handle through the slot.', '120 × 100 × 70 mm', 999, null, null, 15),
  ('parts_bin_open_front', 'print', 'garage', 'Parts bin', 'Open-fronted bin for screws and fixings. Reach in from the front.', '100 × 150 × 75 mm', 899, null, null, 16),
  ('sorting_tray_6', 'print', 'garage', 'Sorting tray', 'Six compartments for screws, nuts and washers.', '180 × 120 × 28 mm', 999, null, null, 17),
  ('extension_lead_winder', 'print', 'garage', 'Lead winder', 'Wind an extension lead or rope so it never tangles.', '220 × 130 × 6 mm', 899, null, null, 18),
  ('funnel_110mm', 'print', 'garage', 'Funnel', 'For oil, screenwash and fuel. Not for food or drink.', '110 × 110 × 115 mm', 699, null, null, 19),
  ('plant_pot_120mm', 'print', 'garden', 'Plant pot, 120 mm', 'Tapered pot with a rolled rim and five drain holes.', '125 × 125 × 105 mm', 799, null, null, 20),
  ('pot_saucer_130mm', 'print', 'garden', 'Pot saucer, 130 mm', 'Catches the water under a pot.', '130 × 130 × 18 mm', 399, null, null, 21),
  ('pot_foot', 'print', 'garden', 'Pot foot', 'Lifts a pot off the patio so it drains. Use three.', '45 × 28 × 16 mm', 399, null, 'Set of 3', 22),
  ('plant_label', 'print', 'garden', 'Plant label', 'A label you push into the soil. Write on it with a paint pen.', '70 × 134 × 2 mm', 299, null, 'Pack of 5', 23),
  ('seedling_tray_12', 'print', 'garden', 'Seedling tray, 12 cells', 'Start seeds in twelve cells, each with a drain hole.', '160 × 120 × 45 mm', 899, null, null, 24),
  ('seed_packet_box', 'print', 'garden', 'Seed packet box', 'Four stepped slots to sort seed packets by month.', '101 × 92 × 80 mm', 999, null, null, 25),
  ('hose_hanger', 'print', 'garden', 'Hose hanger', 'A half-round saddle that holds a coiled garden hose.', '190 × 86 × 95 mm', 1199, null, null, 26),
  ('garden_tool_rail_4_peg', 'print', 'garden', 'Garden tool rail', 'Four sturdy pegs for trowels and forks.', '230 × 37 × 41 mm', 899, null, null, 27),
  ('cane_cap', 'print', 'garden', 'Cane cap', 'Pushes onto a garden cane so nobody catches an eye on it.', '32 × 32 × 29 mm', 299, null, 'Pack of 6', 28),
  ('soil_scoop', 'print', 'garden', 'Compost scoop', 'Scoops compost into pots without spilling it.', '230 × 76 × 76 mm', 699, null, null, 29),
  ('cable_clip_5mm', 'print', 'cables', 'Cable clip, 5 mm', 'Stick-on clip for phone and USB leads.', '19 × 10 × 9 mm', 299, null, 'Pack of 6', 30),
  ('cable_clip_7mm', 'print', 'cables', 'Cable clip, 7 mm', 'Stick-on clip for power and monitor leads.', '21 × 10 × 11 mm', 299, null, 'Pack of 6', 31),
  ('cable_clip_10mm', 'print', 'cables', 'Cable clip, 10 mm', 'Stick-on clip for thick leads and hoses.', '25 × 12 × 14 mm', 349, null, 'Pack of 6', 32),
  ('cable_bar_3_slot', 'print', 'cables', 'Cable bar, 3 slots', 'Sits on the desk and stops chargers sliding off the back.', '66 × 24 × 18 mm', 399, null, null, 33),
  ('cable_bar_5_slot', 'print', 'cables', 'Cable bar, 5 slots', 'The longer bar, for a desk full of chargers.', '106 × 24 × 18 mm', 499, null, null, 34),
  ('zip_tie_mount', 'print', 'cables', 'Cable tie mount', 'Screws down so a cable tie can hold a bundle in place.', '22 × 22 × 7 mm', 299, null, 'Pack of 6', 35),
  ('cord_winder', 'print', 'cables', 'Cord winder', 'Wrap earphones or a charging lead so it travels tidy.', '80 × 45 × 3 mm', 299, null, 'Pack of 2', 36),
  ('spice_rack_3_tier', 'print', 'kitchen', 'Spice rack, 3 tiers', 'Steps the back rows up so you can read every jar. Holds 12.', '180 × 150 × 68 mm', 1499, null, null, 37),
  ('pan_lid_rack_4_slot', 'print', 'kitchen', 'Pan lid rack', 'Stands lids, boards and baking trays on edge in a cupboard.', '125 × 130 × 75 mm', 1199, null, null, 38),
  ('sponge_holder', 'print', 'kitchen', 'Sponge holder', 'Sits by the sink with a drained floor so the sponge dries.', '125 × 75 × 48 mm', 599, null, null, 39),
  ('egg_tray_6', 'print', 'kitchen', 'Egg tray, 6', 'Keeps six eggs from rolling about in the fridge door.', '156 × 106 × 24 mm', 599, null, null, 40),
  ('napkin_holder', 'print', 'kitchen', 'Napkin holder', 'Stands napkins upright on the table.', '150 × 44 × 105 mm', 799, null, null, 41),
  ('spoon_rest', 'print', 'kitchen', 'Spoon rest', 'Keeps a messy spoon off the worktop, with a notch for the handle.', '120 × 90 × 13 mm', 599, null, null, 42),
  ('tablet_recipe_stand', 'print', 'kitchen', 'Recipe stand', 'Props up a tablet or cookbook while you cook.', '120 × 135 × 141 mm', 999, null, null, 43),
  ('wall_hook', 'print', 'home', 'Wall hook', 'A strong hook for coats, bags and coiled leads.', '20 × 30 × 70 mm', 499, null, 'Pack of 2', 44),
  ('key_rail_5_peg', 'print', 'home', 'Key rail', 'Five pegs by the door for keys.', '160 × 32 × 24 mm', 699, null, null, 45),
  ('shelf_bracket_150mm', 'print', 'home', 'Shelf bracket', 'Braced bracket for a shelf up to 170 mm deep. Use two or more.', '150 × 28 × 130 mm', 899, null, 'Pair', 46),
  ('door_stop', 'print', 'home', 'Door stop', 'A wedge that holds a door open, with a hole to hang it up.', '120 × 45 × 26 mm', 499, null, null, 47),
  ('remote_caddy_3_slot', 'print', 'home', 'Remote caddy', 'Stands three remote controls upright, shortest at the front.', '64 × 84 × 95 mm', 799, null, null, 48),
  ('coaster_round', 'print', 'home', 'Coaster', 'Round coaster with a rim to catch drips.', '100 × 100 × 6 mm', 799, null, 'Set of 4', 49),
  ('soap_dish', 'print', 'home', 'Soap dish', 'Raised ribs and a drain gap so the bar dries out.', '120 × 85 × 16 mm', 499, null, null, 50),
  ('toothbrush_holder_4', 'print', 'home', 'Toothbrush holder', 'Four brushes, each with its own drain hole.', '112 × 38 × 60 mm', 599, null, null, 51),
  ('battery_tray_aa_x10', 'print', 'home', 'Battery tray, AA', 'Keeps 10 AA batteries upright in a drawer.', '87 × 37 × 24 mm', 399, null, null, 52),
  ('battery_tray_aaa_x10', 'print', 'home', 'Battery tray, AAA', 'Keeps 10 AAA batteries upright in a drawer.', '67 × 29 × 20 mm', 349, null, null, 53),
  ('desk_tidy_3_section', 'print', 'desk', 'Desk tidy', 'Three stepped sections for pens, notes and small bits.', '180 × 90 × 95 mm', 1199, null, null, 54),
  ('pen_pot', 'print', 'desk', 'Pen pot', 'Six-sided pot for pens and pencils.', '88 × 78 × 100 mm', 699, null, null, 55),
  ('letter_sorter_3_slot', 'print', 'desk', 'Letter sorter', 'Three stepped slots for post and notebooks.', '160 × 90 × 121 mm', 1199, null, null, 56),
  ('laptop_dock_vertical', 'print', 'desk', 'Laptop dock', 'Stands a closed laptop on edge to free up desk space.', '170 × 100 × 48 mm', 1299, null, null, 57),
  ('phone_stand', 'print', 'desk', 'Phone stand', 'Holds a phone at a comfortable angle, with a gap for the charger.', '70 × 90 × 87 mm', 699, null, null, 58),
  ('headphone_hook_under_desk', 'print', 'desk', 'Headphone hook', 'Screws under the desk to hang headphones out of the way.', '98 × 25 × 47 mm', 599, null, null, 59),
  ('sticky_note_tray', 'print', 'desk', 'Sticky note tray', 'Holds a pad of sticky notes with a groove for a pen.', '83 × 100 × 14 mm', 499, null, null, 60),
  ('business_card_holder', 'print', 'desk', 'Business card holder', 'Shows a stack of cards at an angle.', '96 × 52 × 44 mm', 499, null, null, 61),
  ('usb_stick_holder_6', 'print', 'desk', 'USB stick holder', 'Six USB sticks, plug end down.', '72 × 24 × 18 mm', 399, null, null, 62),
  ('sd_card_holder_8', 'print', 'desk', 'Memory card holder', 'Slots for 8 SD cards and 8 microSD cards.', '50 × 46 × 20 mm', 399, null, null, 63),
  ('drawer_bin_50mm', 'print', 'desk', 'Drawer bin, small', 'Open bin for coins, clips and other loose bits.', '50 × 50 × 35 mm', 399, null, 'Pack of 2', 64),
  ('drawer_bin_100mm', 'print', 'desk', 'Drawer bin, long', 'Twice the length, and sits flush beside the small one.', '100 × 50 × 35 mm', 499, null, 'Pack of 2', 65),
  ('kit_5', 'grow', 'kit', 'Grow kit, 5 cm', 'A small pot for a windowsill. Good for herbs and microgreens.', '5 cm', 799, null, null, 66),
  ('kit_7_5', 'grow', 'kit', 'Grow kit, 7.5 cm', 'Our middle size, with room for roots to fill out.', '7.5 cm', 1099, null, null, 67),
  ('kit_10', 'grow', 'kit', 'Grow kit, 10 cm', 'The largest pot, for a fuller plant you can keep cutting from.', '10 cm', 1399, null, null, 68),
  ('set_10', 'grow', 'set', 'Starter set, 10 cm', 'The 10 cm kit with a drip tray and a humidity dome.', '10 cm', 2299, 2697, null, 69),
  ('pot_5', 'grow', 'pot', 'Empty pot, 5 cm', 'The kit pot on its own, with a drain hole.', '5 cm', 299, null, null, 70),
  ('pot_7_5', 'grow', 'pot', 'Empty pot, 7.5 cm', 'The kit pot on its own, with a drain hole.', '7.5 cm', 449, null, null, 71),
  ('pot_10', 'grow', 'pot', 'Empty pot, 10 cm', 'The kit pot on its own, with a drain hole.', '10 cm', 599, null, null, 72),
  ('tray', 'grow', 'acc', 'Drip tray', 'Catches water under the pot. Fits all three sizes.', null, 499, null, null, 73),
  ('dome', 'grow', 'acc', 'Humidity dome', 'Clear cover that keeps seeds warm and damp while they sprout.', null, 799, null, null, 74),
  ('stakes', 'grow', 'acc', 'Label stakes', 'Push into the soil and write on with a paint pen.', null, 299, null, 'Pack of 5', 75),
  ('trellis', 'grow', 'acc', 'Trellis', 'A small lattice for climbing plants.', null, 349, null, null, 76)
on conflict (id) do nothing;
-- The four new shapes stay hidden until they have been test printed.
insert into public.shop_pot_styles (id, name, extra_pence, shown, sort) values
  ('classic', 'Classic', 0, true, 1),
  ('faceted', 'Faceted', 0, true, 2),
  ('twist', 'Twist', 0, true, 3),
  ('bulb', 'Bulb', 0, true, 4),
  ('ribbed', 'Ribbed', 100, false, 5),
  ('stepped', 'Stepped', 100, false, 6),
  ('petal', 'Petal', 200, false, 7),
  ('honeycomb', 'Honeycomb', 200, false, 8)
on conflict (id) do nothing;

-- 5. A record of every change to the shop, so a mistake can be undone in admin.
create table if not exists public.shop_changes (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  who uuid,
  tbl text not null,
  row_id text not null,
  before jsonb,
  after jsonb
);
alter table public.shop_changes enable row level security;
revoke all on public.shop_changes from anon, authenticated;
grant select on public.shop_changes to authenticated;
create policy "Admins read shop changes" on public.shop_changes for select to authenticated using ((select public.is_admin()));
create or replace function public.log_shop_change() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and to_jsonb(old) - 'updated_at' = to_jsonb(new) - 'updated_at' then return new; end if;
  insert into public.shop_changes (who, tbl, row_id, before, after) values (
    auth.uid(), tg_table_name,
    case when tg_op = 'DELETE' then old.id else new.id end,
    case when tg_op = 'INSERT' then null else to_jsonb(old) end,
    case when tg_op = 'DELETE' then null else to_jsonb(new) end);
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.log_shop_change() from public, anon, authenticated;
do $$ declare t text; begin
  foreach t in array array['shop_products', 'shop_pot_styles', 'shop_materials', 'shop_colours'] loop
    execute format('drop trigger if exists log_change on public.%I', t);
    execute format('create trigger log_change after insert or update or delete on public.%I for each row execute function public.log_shop_change()', t);
  end loop;
end $$;

-- 6. Public bucket for product photos. Only admins can add or change them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shop-photos', 'shop-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
create policy "Admins manage shop photos" on storage.objects for all to authenticated
  using (bucket_id = 'shop-photos' and (select public.is_admin()))
  with check (bucket_id = 'shop-photos' and (select public.is_admin()));

-- 7. Trade themes for Digital Studio.
alter table public.projects drop constraint if exists projects_template_check;
alter table public.projects add constraint projects_template_check
  check (template in ('classic', 'bold', 'minimal', 'playful', 'modern', 'rustic', 'editorial', 'electrician', 'plumber', 'builder'));
