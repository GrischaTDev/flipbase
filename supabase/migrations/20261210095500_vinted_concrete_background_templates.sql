-- Erlaubt Betonboden in public.vinted_photo_background_templates.style.

alter table "public"."vinted_photo_background_templates" drop constraint "vinted_photo_background_templates_style_check";

alter table "public"."vinted_photo_background_templates" add constraint "vinted_photo_background_templates_style_check" check ((style = any (array['natural'::text, 'beige'::text, 'stone'::text, 'concrete'::text, 'marble'::text, 'bedding'::text, 'carpet'::text, 'custom'::text]))) not valid;

alter table "public"."vinted_photo_background_templates" validate constraint "vinted_photo_background_templates_style_check";
