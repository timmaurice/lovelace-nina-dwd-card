import { LitElement, html, TemplateResult, css, unsafeCSS } from 'lit';
import { property, state } from 'lit/decorators.js';
import type { HomeAssistant, LovelaceCardEditor, NinaDwdCardConfig, TranslationObject } from './types';
import { localize, translations } from './localize';
import { fireEvent, getNinaAreaNameForEntity } from './utils';
import editorStyles from './styles/editor.styles.scss';

// Schema organized into logical sections
const SCHEMA = [
  { name: 'title', selector: { text: {} } },
  {
    name: 'nina_entity_prefix',
    selector: { select: { mode: 'dropdown' } },
  },
  {
    name: 'dwd_device',
    selector: {
      device: {
        integration: 'dwd_weather_warnings',
      },
    },
  },
  // DWD Map Settings
  {
    type: 'expandable',
    title: 'groups.dwd_map',
    schema: [
      {
        name: 'dwd_map_type',
        selector: { select: { mode: 'dropdown' } },
      },
      {
        name: 'dwd_map_land',
        selector: { select: { mode: 'dropdown' } },
      },
      {
        name: 'map_pin_zone',
        selector: { entity: { domain: 'zone' } },
      },
      {
        name: 'dwd_map_position',
        selector: { select: { mode: 'dropdown' } },
      },
      {
        name: 'show_map_without_warnings',
        selector: { boolean: {} },
      },
    ],
  },
  // Display Options
  {
    type: 'expandable',
    title: 'groups.display_options',
    schema: [
      {
        name: 'max_warnings',
        selector: {
          number: {
            min: 1,
            max: 20,
            step: 1,
            mode: 'box',
          },
        },
      },
      {
        name: 'hide_on_level_below',
        selector: { select: { mode: 'dropdown' } },
      },
      {
        name: 'sort_by',
        selector: { select: { mode: 'dropdown' } },
      },
      {
        name: 'hide_headlines_containing',
        selector: { text: { multiple: true } },
      },
      {
        name: 'description_max_length',
        selector: {
          number: {
            min: 10,
            step: 1,
            mode: 'box',
          },
        },
      },
      {
        name: 'font_size',
        selector: {
          number: {
            min: 10,
            max: 30,
            step: 1,
            mode: 'box',
          },
        },
      },
      {
        name: 'show_nina_area',
        selector: { boolean: {} },
      },
      {
        name: 'hide_description',
        selector: { boolean: {} },
      },
      {
        name: 'hide_instructions',
        selector: { boolean: {} },
      },
      {
        name: 'expand_instructions',
        selector: { boolean: {} },
      },
      {
        name: 'hide_footer',
        selector: { boolean: {} },
      },
      {
        name: 'separate_advance_warnings',
        selector: { boolean: {} },
      },
      {
        name: 'hide_when_no_warnings',
        selector: { boolean: {} },
      },
      {
        name: 'ignore_nina_dwd',
        selector: { boolean: {} },
      },
      {
        name: 'hide_expired',
        selector: { boolean: {} },
      },
      {
        name: 'suppress_warning_text',
        selector: { boolean: {} },
      },
    ],
  },
  // Theme
  {
    type: 'expandable',
    title: 'groups.theme',
    schema: [
      {
        name: 'theme_mode',
        selector: { select: { mode: 'dropdown' } },
      },
    ],
  },
  // AI Translation
  {
    type: 'expandable',
    title: 'groups.translation',
    schema: [
      { name: 'enable_translation', selector: { boolean: {} } },
      {
        name: 'translation_target',
        selector: { select: { mode: 'dropdown' } },
      },
      {
        name: 'ai_entity_id',
        selector: { entity: { domain: 'ai_task' } },
      },
    ],
  },
  { name: 'tap_action', selector: { ui_action: { default_action: 'none' } } },
];

export class NinaDwdCardEditor extends LitElement implements LovelaceCardEditor {
  @property({ attribute: false }) public hass!: HomeAssistant;
  @state() private _config!: NinaDwdCardConfig;

  public setConfig(config: NinaDwdCardConfig): void {
    this._config = config;
  }

  private _colorOverrideChanged(ev: Event): void {
    const target = ev.target as HTMLInputElement & { configValue: string };
    const level = target.configValue as keyof NonNullable<NinaDwdCardConfig['color_overrides']>;
    const value = target.value;

    let newConfig: NinaDwdCardConfig = {
      ...this._config,
      color_overrides: {
        ...this._config.color_overrides,
        [level]: value,
      },
    };
    // Clean up empty values
    if (!value) {
      delete newConfig.color_overrides?.[level];
      if (Object.keys(newConfig.color_overrides || {}).length === 0) {
        // Create a new object without the empty color_overrides
        const { color_overrides, ...rest } = newConfig; // eslint-disable-line @typescript-eslint/no-unused-vars
        newConfig = rest;
      }
    }
    fireEvent(this, 'config-changed', { config: newConfig });
  }

  private _valueChanged(ev: { detail: { value: Partial<NinaDwdCardConfig> } }): void {
    if (!this.hass || !this._config) return;
    const changedValue = ev.detail.value;
    const newConfig = { ...this._config, ...changedValue } as NinaDwdCardConfig;

    // Drop the option once the last fragment was removed.
    if ('hide_headlines_containing' in changedValue && !newConfig.hide_headlines_containing?.length) {
      delete newConfig.hide_headlines_containing;
    }

    // If dwd_device is being cleared, also remove the map setting.
    if ('dwd_device' in changedValue && !newConfig.dwd_device) {
      delete newConfig.dwd_map_type;
      delete newConfig.dwd_map_land;
      delete newConfig.dwd_map_position;
    }

    // If a dwd_device is newly selected, set default map options.
    if ('dwd_device' in changedValue && newConfig.dwd_device && !this._config.dwd_device) {
      newConfig.dwd_map_type = 'state';
      newConfig.dwd_map_land = 'de';
    }

    // If dwd_map_type changed, reset dwd_map_land to the default for that type.
    // This must come after the other logic to avoid being overridden.
    if (
      'dwd_map_type' in changedValue &&
      newConfig.dwd_map_type &&
      newConfig.dwd_map_type !== this._config.dwd_map_type
    ) {
      newConfig.dwd_map_land = newConfig.dwd_map_type === 'region' ? 'SchilderD' : 'de'; // 'SchilderD' is Germany for region
    }

    // If dwd_map_position changed to 'inside' or 'none', clear show_map_without_warnings
    if (
      'dwd_map_position' in changedValue &&
      (newConfig.dwd_map_position === 'inside' || newConfig.dwd_map_position === 'none')
    ) {
      delete newConfig.show_map_without_warnings;
    }

    // Update internal config first
    this._config = newConfig;

    fireEvent(this, 'config-changed', { config: newConfig });

    // Request update to re-render when map position or type changes (to show/hide conditional fields)
    if ('dwd_map_position' in changedValue || 'dwd_map_type' in changedValue) {
      // Use async to ensure the update happens after the event
      setTimeout(() => this.requestUpdate(), 0);
    }
  }

  protected render(): TemplateResult {
    if (!this.hass || !this._config) {
      return html``;
    }

    const ninaEntities = Object.keys(this.hass.states).filter((eid) => {
      const entity = this.hass.entities[eid];
      // Filter for entities from the 'nina' integration.
      // We only want the main warning slot entities, which are binary sensors ending with a slot number.
      return entity?.platform === 'nina' && eid.startsWith('binary_sensor.') && /\d+$/.test(eid);
    });

    const ninaPrefixesMap = new Map<string, { label: string; value: string }>();
    ninaEntities.forEach((eid) => {
      const prefix = eid.replace(/_?\d+$/, '');
      if (!ninaPrefixesMap.has(prefix)) {
        ninaPrefixesMap.set(prefix, { label: getNinaAreaNameForEntity(this.hass, eid, prefix), value: prefix });
      }
    });

    const ninaPrefixes = Array.from(ninaPrefixesMap.values());

    const hasNinaAreas = Array.isArray(this._config.nina_entity_prefix)
      ? this._config.nina_entity_prefix.length > 0
      : !!this._config.nina_entity_prefix;

    const lang = this.hass.language || 'en';
    const mapType = this._config.dwd_map_type || 'state';
    const langOptionsKey = mapType === 'region' ? 'dwd_map_region_options' : 'dwd_map_land_options';

    const getLangOptions = (lang: string, key: string): Record<string, string> => {
      const langTranslations = translations[lang as keyof typeof translations] as unknown as TranslationObject;
      if (!langTranslations) return {};

      return ((langTranslations.editor as TranslationObject)[key] as Record<string, string>) || {};
    };
    let langOptions = getLangOptions(lang, langOptionsKey);
    if (Object.keys(langOptions).length === 0) {
      langOptions = getLangOptions('en', langOptionsKey);
    }

    const hideLevelOptions = [
      {
        value: '2',
        label: `2 / ${localize(this.hass, 'component.nina-dwd-card.editor.hide_on_level_below_options.moderate')}`,
      },
      {
        value: '3',
        label: `3 / ${localize(this.hass, 'component.nina-dwd-card.editor.hide_on_level_below_options.severe')}`,
      },
    ];

    // Helper function to process and filter schema items recursively
    const computeSchema = (items: Record<string, unknown>[]): Record<string, unknown>[] => {
      return items.reduce(
        (acc, item) => {
          // Filtering Logic
          if (item.name === 'map_pin_zone' && this._config.dwd_map_type !== 'state') {
            return acc;
          }
          if (item.name === 'show_nina_area' && !hasNinaAreas) {
            return acc;
          }
          if (item.name === 'description_max_length' && this._config.hide_description) {
            return acc;
          }
          if (
            item.name === 'show_map_without_warnings' &&
            this._config.dwd_map_position !== 'above' &&
            this._config.dwd_map_position !== 'below'
          ) {
            return acc;
          }

          // Create a shallow copy to avoid mutation
          const newItem = { ...item };

          // Handle expandable sections
          if (newItem.type === 'expandable' && Array.isArray(newItem.schema)) {
            const nestedSchema = computeSchema(newItem.schema as Record<string, unknown>[]);
            // If nested schema is empty, don't include this section
            if (nestedSchema.length === 0) {
              return acc;
            }
            newItem.schema = nestedSchema;
            newItem.title =
              typeof newItem.title === 'string' ? localize(this.hass, `editor.${newItem.title}`) : newItem.title;

            acc.push(newItem);
            return acc;
          }

          // Apply Transformations (Options, Translations)
          if (newItem.name === 'dwd_map_land') {
            newItem.selector = {
              select: {
                mode: 'dropdown',
                clearable: true,
                options: Object.keys(langOptions)
                  .filter((key) => key !== 'none')
                  .map((key) => ({
                    value: key,
                    label: langOptions[key],
                  })),
              },
            };
          } else if (newItem.name === 'dwd_map_type') {
            newItem.selector = {
              select: {
                mode: 'dropdown',
                clearable: false,
                options: ['state', 'region'].map((key) => ({
                  value: key,
                  label: localize(this.hass, `editor.dwd_map_type_options.${key}`),
                })),
              },
            };
          } else if (newItem.name === 'dwd_map_position') {
            newItem.selector = {
              select: {
                mode: 'dropdown',
                options: ['inside', 'above', 'below', 'none'].map((key) => ({
                  value: key,
                  label: localize(this.hass, `editor.dwd_map_position_options.${key}`),
                })),
              },
            };
          } else if (newItem.name === 'hide_on_level_below') {
            newItem.selector = {
              select: {
                mode: 'dropdown',
                options: hideLevelOptions,
              },
            };
          } else if (newItem.name === 'sort_by') {
            newItem.selector = {
              select: {
                mode: 'dropdown',
                options: ['severity', 'newest'].map((key) => ({
                  value: key,
                  label: localize(this.hass, `editor.sort_by_options.${key}`),
                })),
              },
            };
          } else if (newItem.name === 'theme_mode') {
            newItem.selector = {
              select: {
                mode: 'dropdown',
                options: ['auto', 'light', 'dark'].map((key) => ({
                  value: key,
                  label: localize(this.hass, `editor.theme_mode_options.${key}`),
                })),
              },
            };
          } else if (newItem.name === 'translation_target') {
            newItem.selector = {
              select: {
                mode: 'dropdown',
                options: [
                  { value: 'English', label: 'English' },
                  { value: 'Swiss German', label: 'Schwiizerdütsch (Swiss German)' },
                  { value: 'Bavarian', label: 'Bairisch (Bavarian)' },
                  { value: 'Austrian German', label: 'Österreichisches Deutsch (Austrian German)' },
                  { value: 'Swabian', label: 'Schwäbisch (Swabian)' },
                  { value: 'Low German', label: 'Plattdütsch (Low German)' },
                  { value: 'Kölsch', label: 'Kölsch (Cologne Dialect)' },
                  { value: 'Wäller Platt', label: 'Wäller Platt (Westerwald Dialect)' },
                  { value: 'French', label: 'Français (French)' },
                  { value: 'Spanish', label: 'Español (Spanish)' },
                  { value: 'Italian', label: 'Italiano (Italian)' },
                  { value: 'Dutch', label: 'Nederlands (Dutch)' },
                  { value: 'Polish', label: 'Polski (Polish)' },
                  { value: 'Czech', label: 'Čeština (Czech)' },
                  { value: 'Danish', label: 'Dansk (Danish)' },
                ],
              },
            };
          } else if (newItem.name === 'nina_entity_prefix') {
            newItem.selector = {
              select: {
                mode: 'dropdown',
                clearable: true,
                multiple: true,
                options: ninaPrefixes,
              },
            };
          }

          acc.push(newItem);
          return acc;
        },
        [] as Record<string, unknown>[],
      );
    };

    const schema = computeSchema(SCHEMA);

    const formData = {
      ...this._config,
      nina_entity_prefix: this._config.nina_entity_prefix
        ? Array.isArray(this._config.nina_entity_prefix)
          ? this._config.nina_entity_prefix
          : [this._config.nina_entity_prefix]
        : [],
    };

    return html`
      <ha-card>
        <div class="card-content card-config">
          <ha-form
            .schema=${schema}
            .hass=${this.hass}
            .data=${formData}
            .computeLabel=${(s: { name: string }) => localize(this.hass, `component.nina-dwd-card.editor.${s.name}`)}
            @value-changed=${this._valueChanged}
          ></ha-form>
          <div class="color-overrides-section">
            <div class="section-header">
              ${localize(this.hass, 'component.nina-dwd-card.editor.theme.color_overrides')}
            </div>
            <div class="color-grid">
              <ha-input
                .label=${localize(this.hass, 'component.nina-dwd-card.editor.color_overrides.no_warning')}
                .value=${this._config.color_overrides?.no_warning || ''}
                .configValue=${'no_warning'}
                @change=${this._colorOverrideChanged}
                placeholder="#c5e566"
              ></ha-input>
              <ha-input
                .label=${localize(this.hass, 'component.nina-dwd-card.editor.color_overrides.minor')}
                .value=${this._config.color_overrides?.minor || ''}
                .configValue=${'minor'}
                @change=${this._colorOverrideChanged}
                placeholder="#ffeb3b"
              ></ha-input>
              <ha-input
                .label=${localize(this.hass, 'component.nina-dwd-card.editor.color_overrides.moderate')}
                .value=${this._config.color_overrides?.moderate || ''}
                .configValue=${'moderate'}
                @change=${this._colorOverrideChanged}
                placeholder="#fb8c00"
              ></ha-input>
              <ha-input
                .label=${localize(this.hass, 'component.nina-dwd-card.editor.color_overrides.severe')}
                .value=${this._config.color_overrides?.severe || ''}
                .configValue=${'severe'}
                @change=${this._colorOverrideChanged}
                placeholder="#e53935"
              ></ha-input>
              <ha-input
                .label=${localize(this.hass, 'component.nina-dwd-card.editor.color_overrides.extreme')}
                .value=${this._config.color_overrides?.extreme || ''}
                .configValue=${'extreme'}
                @change=${this._colorOverrideChanged}
                placeholder="#880e4f"
              ></ha-input>
            </div>
          </div>
        </div>
      </ha-card>
    `;
  }

  static styles = css`
    ${unsafeCSS(editorStyles)}
  `;
}

// A duplicate Lovelace resource entry loads this bundle twice. An unguarded define throws and
// takes the second copy down with it, so register only if nobody registered us before.
if (!customElements.get('nina-dwd-card-editor')) {
  customElements.define('nina-dwd-card-editor', NinaDwdCardEditor);
}
