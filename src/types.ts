export interface TranslationObject {
  [key: string]: string | TranslationObject;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface LovelaceCardConfig {
  type: string;
  [key: string]: any;
}

export interface LovelaceGridOptions {
  columns?: number | 'full';
  min_columns?: number;
  max_columns?: number;
  rows?: number | 'auto';
  min_rows?: number;
  max_rows?: number;
}

export interface LovelaceCard extends HTMLElement {
  hass?: HomeAssistant;
  setConfig(config: LovelaceCardConfig): void;
  getCardSize?(): number | Promise<number>;
  getGridOptions?(): LovelaceGridOptions;
}

export interface LovelaceCardEditor extends HTMLElement {
  hass?: HomeAssistant;
  setConfig(config: LovelaceCardConfig): void;
}

export interface HaCard extends LovelaceCard {
  header?: string;
}

declare global {
  interface HTMLElementTagNameMap {
    // Cast to HaCard to support header property
    'ha-card': HaCard;
    'hui-error-card': LovelaceCard;
  }
}

export interface NinaWarning {
  /** NINA does not guarantee a headline; it can be missing or empty. */
  headline?: string | null;
  /** NINA does not guarantee a description; it can be missing or empty. */
  description?: string | null;
  sender: string;
  entity_id: string;
  severity: 'Minor' | 'Moderate' | 'Severe' | 'Extreme' | 'Unknown';
  start: string;
  instruction?: string;
  expires: string;
  warning_id?: string;
  sent?: string;
  /** Names of the NINA warning areas this warning was reported for. */
  areas?: string[];
  /** The NINA device behind each area name, for linking the area chip. */
  areaDevices?: Record<string, string>;
}

export interface DwdWarning {
  /** The DWD integration does not guarantee a headline; it can be missing or empty. */
  headline?: string | null;
  /** The DWD integration does not guarantee a description; it can be missing or empty. */
  description?: string | null;
  entity_id: string;
  level: number;
  start: string;
  end: string;
  instruction?: string;
  event?: number;
}

export interface NinaDwdCardConfig extends LovelaceCardConfig {
  title?: string;
  nina_entity_prefix?: string | string[];
  max_warnings?: number;
  dwd_device?: string;
  dwd_map_land?: string;
  map_pin_zone?: string;
  debug_mode?: boolean;
  suppress_warning_text?: boolean;
  show_map_without_warnings?: boolean;
  hide_when_no_warnings?: boolean;
  /** A warning without a headline still shows its description, as the headline. */
  hide_description?: boolean;
  hide_instructions?: boolean;
  expand_instructions?: boolean;
  hide_footer?: boolean;
  show_nina_area?: boolean;
  separate_advance_warnings?: boolean;
  hide_on_level_below?: number;
  /** `severity` (default) puts the most severe warning first, `newest` the one that started last. */
  sort_by?: 'severity' | 'newest';
  hide_headlines_containing?: string[];
  /** Hides DWD weather warnings relayed by NINA, not the local DWD source. Defaults to false. */
  ignore_nina_dwd?: boolean;
  /** Hides warnings whose end time has passed. Defaults to true. */
  hide_expired?: boolean;
  theme_mode?: 'auto' | 'light' | 'dark';
  color_overrides?: {
    no_warning?: string;
    minor?: string;
    moderate?: string;
    severe?: string;
    extreme?: string;
  };
  enable_translation?: boolean;
  translation_target?: string;
  ai_entity_id?: string;
  description_max_length?: number;
  font_size?: number;
  /**
   * Runs when the card is tapped outside its own links and buttons. The frontend
   * performs it (navigate, more-info, perform-action, ...), the card never interprets it.
   */
  tap_action?: { action: string; [key: string]: unknown };
}

export interface HomeAssistant {
  auth: any;
  connection: any;
  connected: boolean;
  states: Record<string, any>;
  entities: Record<string, any>;
  devices: Record<string, any>;
  areas: Record<string, any>;
  services: Record<string, any>;
  config: any;
  themes: {
    darkMode: boolean;
    themes: Record<string, any>;
  };
  selectedTheme: string | null;
  panels: Record<string, any>;
  panelUrl: string;
  language: string;
  selectedLanguage: string | null;
  locale: {
    language: string;
    number_format: string;
    time_format: string;
    /** 'local' (browser zone) or 'server' (zone of `config.time_zone`). */
    time_zone?: string;
  };
  resources: any;
  localize: (key: string, ...args: any[]) => string;
  translationMetadata: any;
  suspendWhenHidden: boolean;
  enableShortcuts: boolean;
  vibrate: boolean;
  dockedSidebar: 'docked' | 'always_hidden' | 'auto';
  defaultPanel: string;
  moreInfoEntityId: string | null;
  user: any;
  callService: (
    domain: string,
    service: string,
    serviceData?: Record<string, any>,
    target?: {
      entity_id?: string | string[];
      device_id?: string | string[];
      area_id?: string | string[];
    },
    notify?: boolean,
    returnResponse?: boolean,
  ) => Promise<any>;
  callApi: <T>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    parameters?: Record<string, any>,
    headers?: Record<string, string>,
  ) => Promise<T>;
  callWS: <T>(msg: any) => Promise<T>;
  loadBackendTranslation: (category: string, integration?: string | string[], configFlow?: boolean) => Promise<any>;
}
