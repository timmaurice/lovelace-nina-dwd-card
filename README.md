# NINA and DWD Warnings Card

[![Marketplace / HACS](https://img.shields.io/badge/Marketplace%20%2F%20HACS-Default-41BDF5.svg?style=flat-square)](https://hacs.xyz/docs/marketplace/)
![GitHub release (latest by date)](https://img.shields.io/github/v/release/timmaurice/lovelace-nina-dwd-card?style=flat-square)
![GitHub downloads](https://img.shields.io/github/downloads/timmaurice/lovelace-nina-dwd-card/total?style=flat-square)
![GitHub last commit](https://img.shields.io/github/last-commit/timmaurice/lovelace-nina-dwd-card.svg?style=flat-square)
![GitHub code size](https://img.shields.io/github/languages/code-size/timmaurice/lovelace-nina-dwd-card.svg?style=flat-square)
![GitHub license](https://img.shields.io/github/license/timmaurice/lovelace-nina-dwd-card?style=flat-square)

A custom Lovelace card for Home Assistant to display warnings from NINA (Notfall-Informations- und Nachrichten-App) and DWD (Deutscher Wetterdienst) sensors.

## Features

- Displays current and advance warnings from [NINA](https://www.home-assistant.io/integrations/nina/) and [DWD](https://www.home-assistant.io/integrations/dwd_weather_warnings/) integrations.
- Consolidates warnings from multiple NINA binary sensors and DWD sensors into a single card.
- **Context-aware icons**: DWD warnings display specific icons based on warning type (frost, thunderstorm, wind, rain, snow, etc.).
- Color-coded headlines based on warning severity/level.
- Intelligently deduplicates warnings:
  - Prioritizes the original DWD alert over NINA rebroadcasts.
  - Merges identical warnings (same headline, description, instruction) into a single entry with the earliest start and latest end time, if their time ranges overlap or touch.
- Automatically sorts warnings by severity, displaying the most critical alerts first.
- Formats warning start and end times for readability, with the date spelled out for warnings outside the current week.
- Hides warnings that have already ended, without waiting for the next integration poll.
- Shows a "No Warnings" message when no active warnings are present, and a grey "Warning data unavailable" when a configured NINA area or DWD device cannot be read.
- Displays sender information and a direct link to the official warning page on BUND.DE for NINA warnings.
- Lets you fold a warning you have read to a single line with the eye icon in its footer. A tap on the line unfolds it again. Each device remembers this on its own, and a new warning always shows in full.
- Designed to be fully customizable through the visual editor.
- Keeps the height set in the Layout tab of a sections view: the warnings scroll inside the card instead of running over the cards below.

## AI Translation

The card supports AI-powered translation of warning content using Home Assistant's `ai_task.generate_data` service.

**Important**: To use this feature, you need to:

1. Have an AI Task integration configured in Home Assistant (e.g., with Google Gemini or OpenAI)
2. Provide the `ai_entity_id` of your AI task entity (e.g., `ai_task.google_ai_task`)

### Setup

1.  **Enable Translation**: In the card editor, expand the "AI Translation" section and toggle "Enable Translation".
2.  **Configure Settings**:
    - **`translation_target`**: Target language for translation (selected from a dropdown of common European languages)
    - **`ai_entity_id`**: AI Task entity to use for translation (selected from a dropdown of available `ai_task` entities)

**Note**: The AI prompt is standardized and cannot be customized. It instructs the AI to return a JSON object with `headline`, `description`, and `instruction` keys.

**Note**: Translation happens asynchronously. You might see the original text briefly before the translation appears. Translations are cached for the duration of the session to minimize API calls.

## Localization

The editor is available in the following languages:

- English
- German

<details>
<summary>Contributing Translations</summary>

If you would like to contribute a new translation:

1.  Fork the repository on GitHub.
2.  In the `src/translation` directory, copy `en.json` and rename it to your language code (e.g., `fr.json` for French).
3.  Translate all the values in the new file.
4.  Submit a pull request with your changes.

</details>

<img src="https://raw.githubusercontent.com/timmaurice/lovelace-nina-dwd-card/main/image.png" alt="NINA and DWD Warnings Card Screenshot" width="500">

https://github.com/user-attachments/assets/40e838be-c7ba-4726-92b1-018418bba779

<!-- ha-marketplace:exclude-start -->

## Installation

### Marketplace or HACS (Recommended)

This card is in the default catalog. From Home Assistant 2026.11, find it under **Settings** → **Marketplace**; on earlier versions, in the [Home Assistant Community Store (HACS)](https://hacs.xyz/). The button opens it in whichever of the two your Home Assistant has:

<a href="https://my.home-assistant.io/redirect/hacs_repository/?owner=timmaurice&repository=lovelace-nina-dwd-card&category=plugin" target="_blank" rel="noreferrer noopener"><img src="https://my.home-assistant.io/badges/hacs_repository.svg" alt="Open this repository in the Marketplace or HACS of your Home Assistant instance." /></a>

<details>
<summary>Manual Installation</summary>

1.  Download the `nina-dwd-card.js` file from the latest release.
2.  Place the `nina-dwd-card.js` file in your `config/www` directory.
3.  Add the resource reference to your Lovelace configuration under `Settings` -> `Dashboards` -> `...` -> `Resources`.
    - URL: `/local/nina-dwd-card.js`
    - Resource Type: `JavaScript Module`

You can now add the card to your dashboard.

</details>

<!-- ha-marketplace:exclude-end -->

## Configuration

| Name                        | Type           | Default      | Description                                                                                                                 |
| --------------------------- | -------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `type`                      | string         | **Required** | `custom:nina-dwd-card`                                                                                                      |
| `title`                     | string         | `(none)`     | The title of the card.                                                                                                      |
| `nina_entity_prefix`        | string or list | `(none)`     | The NINA warning area prefix(es), selected via the editor dropdown. Can be a single prefix or an array of prefixes.         |
| `max_warnings`              | number         | `5`          | The maximum number of warnings to display on the card.                                                                      |
| `dwd_device`                | string         | `(none)`     | A DWD Weather Warnings device. The card will find the `current` and `advance` warning sensors from it.                      |
| `dwd_map_type`              | string         | `state`      | The type of DWD map to display. Can be `state` (by district) or `region`.                                                   |
| `dwd_map_land`              | string         | `de`         | The German state ("Bundesland") or region to display the DWD warning map for.                                               |
| `dwd_map_position`          | string         | `inside`     | The position of the DWD map. Can be `inside` the first warning, `above` or `below` all warnings, or `none` to hide the map. |
| `map_pin_zone` **(BETA)**   | string         | **Optional** | Entity ID of a Home Assistant zone (e.g., `zone.home`) to mark on the map. Only available when `dwd_map_type` is `state`.   |
| `show_map_without_warnings` | boolean        | `false`      | Shows the map even when there are no warnings. Only works when `dwd_map_position` is `above` or `below`.                    |
| `hide_on_level_below`       | number         | `(none)`     | Filters out warnings that are below the selected severity threshold (e.g., 2 for Moderate).                                 |
| `hide_headlines_containing` | list           | `(none)`     | Hides warnings whose headline contains one of these fragments (case-insensitive), e.g. `Hitze`.                             |
| `ignore_nina_dwd`           | boolean        | `false`      | Hides DWD warnings relayed by NINA (sender `Deutscher Wetterdienst` or `DWD`); local DWD warnings are kept.                 |
| `show_nina_area`            | boolean        | `false`      | Shows the NINA warning area(s) of a warning. For admins each area links to its NINA device.                                 |
| `hide_description`          | boolean        | `false`      | Hides the warning text. A warning without a headline still shows the start of its text as the headline.                     |
| `hide_instructions`         | boolean        | `false`      | Hides the recommended actions ("Handlungsempfehlungen") for each warning.                                                   |
| `expand_instructions`       | boolean        | `false`      | Shows the recommended actions unfolded instead of collapsed.                                                                |
| `hide_footer`               | boolean        | `false`      | Hides the footer containing the source and info icon.                                                                       |
| `separate_advance_warnings` | boolean        | `false`      | Displays current warnings and advance warnings in separate sections.                                                        |
| `suppress_warning_text`     | boolean        | `false`      | Removes \"Amtliche (Unwetter)warnung vor\" and \"VORABINFORMATION UNWETTER vor\" from the headline.                         |
| `description_max_length`    | number         | `(none)`     | The maximum number of characters to display in the warning description.                                                     |
| `font_size`                 | number         | `(none)`     | The font size for the card content in pixels.                                                                               |
| `hide_when_no_warnings`     | boolean        | `false`      | Hides the card when there are no active warnings, except in edit mode or while a source cannot be read.                     |
| `hide_expired`              | boolean        | `true`       | Hides warnings whose end time has passed, and drops them the moment they expire instead of waiting for the next poll.       |
| `sort_by`                   | string         | `severity`   | Order of the warnings: `severity` (most severe first) or `newest` (latest start first).                                     |
| `theme_mode`                | string         | `auto`       | Overrides the card's theme mode. Options: `auto`, `light`, `dark`.                                                          |
| `color_overrides`           | object         | `(none)`     | Overrides the default severity colors. Keys: `no_warning`, `minor`, `moderate`, `severe`, `extreme`.                        |
| `enable_translation`        | boolean        | `false`      | Translates headline, description and recommended actions with an AI Task entity. See [AI Translation](#ai-translation).     |
| `translation_target`        | string         | `English`    | The language warnings are translated into, selected from the editor dropdown (e.g. `French`, `Bavarian`).                   |
| `ai_entity_id`              | string         | `(none)`     | The `ai_task` entity used for the translation. Without it Home Assistant's preferred AI Task entity is used.                |
| `tap_action`                | object         | `(none)`     | Runs a Home Assistant action when the card is tapped. See [Tap action](#tap-action).                                        |

> [!IMPORTANT]
> **Changed behaviour: expired warnings are hidden.** The card used to show a warning whose end time
> had passed until the integration polled again. It now drops such warnings, and drops them the
> moment they expire. Both sources can report an end time that has already passed while the advisory
> is still the current one - NINA re-broadcasts sometimes carry an `expires` in the past - so if you
> relied on seeing those entries, set `hide_expired: false` to get the old behaviour back.

> [!NOTE]
> **Debug Mode**: The `debug_mode` option is not available in the visual editor. It can only be configured via YAML. When enabled, it displays an overlay showing the map padding areas and boundary coordinates, which is useful for fine-tuning map positioning.

> [!NOTE]
> **Read-only users**: The card loads a NINA warning's text through the `nina.get_details` action, which users in Home Assistant's read-only group may not call. For them the card reads the sensors the NINA integration creates next to each warning slot instead: headline, sender, severity and times, but no description or recommended actions. Home Assistant creates the _Sent_, _Start_ and _Expires_ sensors disabled; enable them if read-only users should see when a warning was issued.

### Examples

```yaml
type: custom:nina-dwd-card
title: Warnings
# Can be a single prefix (string) or multiple prefixes (array of strings):
nina_entity_prefix:
  - binary_sensor.warning_berlin
  - binary_sensor.warning_potsdam
max_warnings: 3
dwd_device: 1234567890abcdef1234567890abcdef # Device ID for your DWD integration
dwd_map_land: de # For Germany
dwd_map_type: state
dwd_map_position: above
show_map_without_warnings: true # Keep map visible even without warnings
hide_on_level_below: 2 # Filters out warnings with level "Minor" (1)
hide_headlines_containing: # Hides warnings whose headline contains one of these (case-insensitive)
  - Hitze
  - Frost
show_nina_area: true # Shows which NINA area each warning belongs to
hide_description: false
hide_instructions: false
expand_instructions: true # Recommended actions start unfolded
hide_footer: false
separate_advance_warnings: true
hide_when_no_warnings: true
hide_expired: true # Drops warnings that have already ended (default)
ignore_nina_dwd: true # Use the local DWD integration for weather warnings instead of NINA
sort_by: severity # or newest: the warning that started last comes first
theme_mode: auto
color_overrides:
  severe: '#ff0000'
  extreme: '#880e4f'
```

### Tap action

`tap_action` runs when you tap the card anywhere outside its own buttons and links. The map, the
BUND.DE link, "show more" and the info icon keep their own function. The example opens a
[Bubble Card](https://github.com/Clooos/Bubble-Card) popup, which shows the full warning text:

```yaml
type: custom:nina-dwd-card
nina_entity_prefix: binary_sensor.warning_berlin
tap_action:
  action: navigate
  navigation_path: '#warning-popup'
```

<!-- ha-marketplace:exclude-start -->

## Development

<details>
<summary>To contribute to the development, you'll need to set up a build environment.</summary>

1.  **Clone the repository:**

    ```bash
    git clone https://github.com/timmaurice/lovelace-nina-dwd-card.git
    cd lovelace-nina-dwd-card
    ```

2.  **Install dependencies:**

    ```bash
    npm install
    ```

3.  **Build the card:**
    This command will build for changes in the `src` directory and rebuild the card.

    ```bash
    npm run build
    ```

4.  In your Home Assistant instance, you will need to configure Lovelace to use the local development version of the card from `dist/nina-dwd-card.js`.

5.  **Run the end-to-end tests** (needs Docker). From a fresh clone:

    ```bash
    npm ci
    npx playwright install chromium
    npm run build
    npm run test:e2e
    ```

    The suite starts the Home Assistant in `test-env/` (port 8135), creates the `admin` / `password`
    test user on first start and runs the Playwright specs. The same steps run in CI (`e2e` job).

</details>

<!-- ha-marketplace:exclude-end -->

---

For further assistance or to [report issues](https://github.com/timmaurice/lovelace-nina-dwd-card/issues), please visit the [GitHub repository](https://github.com/timmaurice/lovelace-nina-dwd-card).

## ☕ Support My Work

[<img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" height="30" />](https://www.buymeacoffee.com/timmaurice)
