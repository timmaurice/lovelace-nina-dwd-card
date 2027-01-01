import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/nina-dwd-card';
import { NinaDwdCard } from '../src/nina-dwd-card';
import { translationCache } from '../src/translation-cache';
import { DwdWarning, HomeAssistant, NinaDwdCardConfig, HaCard, NinaWarning } from '../src/types';
import { getWarningHeadline, isHeadlineHidden, stripWarningPrefix } from '../src/utils';

// Mock console.info
vi.spyOn(console, 'info').mockImplementation(() => undefined);

const createMockHass = (): HomeAssistant =>
  ({
    localize: (key: string, placeholders?: Record<string, string>) => {
      if (key === 'card.source' && placeholders?.sender) {
        return `Source: ${placeholders.sender}`;
      }
      if (key === 'card.no_warnings') {
        return 'No Warnings';
      }
      return key; // Return key for other unhandled cases
    },
    language: 'en',
    locale: { language: 'en', number_format: 'comma_decimal', time_format: '24' },
    states: {},
    entities: {},
    devices: {},
    callWS: vi.fn(),
    config: {
      latitude: 52.52,
      longitude: 13.4,
      elevation: 34,
      unit_system: {
        length: 'km',
        mass: 'kg',
        temperature: '°C',
        volume: 'L',
      },
      location_name: 'Home',
      time_zone: 'Europe/Berlin',
      components: [],
      version: '2024.1.0',
      whitelist_external_dirs: [],
    },
  }) as unknown as HomeAssistant;

/** Quiet sources: every configured one can be read and none holds a warning. */
const addQuietSources = (hass: HomeAssistant): void => {
  hass.states['binary_sensor.nina_warnung_1'] = { state: 'off', attributes: {} };
  for (const kind of ['current', 'advance']) {
    const id = `sensor.berlin_${kind}_warning_level`;
    hass.entities[id] = { entity_id: id, device_id: 'mock-dwd-device' };
    hass.states[id] = { state: '0', attributes: { warning_count: 0 } };
  }
};

/** A timestamp relative to now, for warnings that must not count as expired. */
const hoursFromNow = (hours: number): string => new Date(Date.now() + hours * 3_600_000).toISOString();

describe('NinaDwdCard', () => {
  let element: NinaDwdCard;
  let hass: HomeAssistant;
  let config: NinaDwdCardConfig;

  beforeEach(() => {
    hass = createMockHass();

    config = {
      type: 'custom:nina-dwd-card',
      nina_entity_prefix: 'binary_sensor.nina_warnung',
      dwd_device: 'mock-dwd-device',
    };

    element = document.createElement('nina-dwd-card') as NinaDwdCard;
    document.body.appendChild(element);
  });

  afterEach(() => {
    document.body.removeChild(element);
    vi.clearAllMocks();
    translationCache.clear();
  });

  describe('sort_by', () => {
    // The example from issue #108: a long storm warning, then a short thunderstorm inside it.
    const render = async (sortBy?: NinaDwdCardConfig['sort_by']) => {
      const warnings = [
        ['STURMBÖEN', 'Moderate', -20],
        ['STARKEM GEWITTER', 'Moderate', -1],
        ['FROST', 'Minor', 0],
        ['ORKANBÖEN', 'Severe', -30],
      ] as const;
      for (const [i, [headline, severity, startHours]] of warnings.entries()) {
        hass.states[`binary_sensor.nina_warnung_${i + 1}`] = {
          state: 'on',
          attributes: { id: `w${i}`, headline, severity, start: hoursFromNow(startHours) },
        };
      }
      element.hass = hass;
      element.setConfig({ ...config, sort_by: sortBy });
      await element.updateComplete;
      return Array.from(element.shadowRoot!.querySelectorAll('.headline')).map((h) => h.textContent?.trim());
    };

    it('puts the most severe warning first by default', async () => {
      expect(await render()).toEqual(['ORKANBÖEN', 'STURMBÖEN', 'STARKEM GEWITTER', 'FROST']);
    });

    it('puts the warning that started last first with newest', async () => {
      expect(await render('newest')).toEqual(['FROST', 'STARKEM GEWITTER', 'STURMBÖEN', 'ORKANBÖEN']);
    });

    it('keeps the most severe warnings within max_warnings with newest', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { id: 'flood', headline: 'HOCHWASSER', severity: 'Extreme', start: hoursFromNow(-48) },
      };
      for (let i = 2; i <= 6; i++) {
        hass.states[`binary_sensor.nina_warnung_${i}`] = {
          state: 'on',
          attributes: { id: `minor${i}`, headline: `Meldung ${i}`, severity: 'Minor', start: hoursFromNow(-i / 60) },
        };
      }
      element.hass = hass;
      element.setConfig({ ...config, sort_by: 'newest', max_warnings: 5 });
      await element.updateComplete;
      const headlines = Array.from(element.shadowRoot!.querySelectorAll('.headline')).map((h) => h.textContent?.trim());
      expect(headlines).toEqual(['Meldung 2', 'Meldung 3', 'Meldung 4', 'Meldung 5', 'HOCHWASSER']);
    });

    it('drops the oldest of equally severe warnings beyond max_warnings with newest', async () => {
      // Slot 1 holds the oldest warning, so the order the slots are read in would keep it.
      for (let i = 1; i <= 6; i++) {
        hass.states[`binary_sensor.nina_warnung_${i}`] = {
          state: 'on',
          attributes: { id: `w${i}`, headline: `Meldung ${i}`, severity: 'Moderate', start: hoursFromNow(i - 7) },
        };
      }
      element.hass = hass;
      element.setConfig({ ...config, sort_by: 'newest', max_warnings: 5 });
      await element.updateComplete;
      const headlines = Array.from(element.shadowRoot!.querySelectorAll('.headline')).map((h) => h.textContent?.trim());
      expect(headlines).toEqual(['Meldung 6', 'Meldung 5', 'Meldung 4', 'Meldung 3', 'Meldung 2']);
    });
  });

  describe('Initialization and Configuration', () => {
    it('should create the component instance', () => {
      expect(element).toBeInstanceOf(HTMLElement);
      expect(element.tagName.toLowerCase()).toBe('nina-dwd-card');
    });

    it('should render a configuration hint instead of throwing when no entities are provided', async () => {
      // A configuration without a warning source is what the card picker
      // previews, so it must render something rather than a red error card.
      expect(() => element.setConfig({ type: 'custom:nina-dwd-card' })).not.toThrow();

      element.hass = hass;
      await element.updateComplete;

      expect(element.shadowRoot?.querySelector('ha-card')).not.toBeNull();
      expect(element.shadowRoot?.querySelector('.no-warnings')?.textContent?.trim()).toBe(
        'Select at least one NINA warning area or a DWD device in the card configuration.',
      );
    });
  });

  describe('tap_action', () => {
    const tap = { action: 'navigate', navigation_path: '#warning-popup' };

    const renderWarning = async (tapAction?: NinaDwdCardConfig['tap_action']) => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { headline: 'NINA Test Warning', severity: 'Minor', start: new Date().toISOString() },
      };
      element.hass = hass;
      element.setConfig({ ...config, tap_action: tapAction });
      await element.updateComplete;
      const actions: unknown[] = [];
      element.addEventListener('hass-action', (ev) => actions.push((ev as CustomEvent).detail));
      return actions;
    };

    it('hands the configured action to the frontend when the card is tapped', async () => {
      const actions = await renderWarning(tap);
      element.shadowRoot!.querySelector<HTMLElement>('.headline')!.click();
      expect(actions).toEqual([{ config: { tap_action: tap }, action: 'tap' }]);
      expect(element.shadowRoot!.querySelector<HTMLElement>('ha-card')!.style.cursor).toBe('pointer');
    });

    it('leaves the buttons of the card to their own click', async () => {
      const actions = await renderWarning(tap);
      const moreInfo = vi.fn();
      element.addEventListener('hass-more-info', moreInfo);
      element.shadowRoot!.querySelector<HTMLElement>('.info-button')!.click();
      expect(moreInfo).toHaveBeenCalledOnce();
      expect(actions).toEqual([]);
    });

    it('lets the recommended actions panel open without running the action', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { headline: 'NINA Test Warning', instruction: 'Stay inside.', start: new Date().toISOString() },
      };
      element.hass = hass;
      element.setConfig({ ...config, tap_action: tap });
      await element.updateComplete;
      const actions: unknown[] = [];
      element.addEventListener('hass-action', (ev) => actions.push((ev as CustomEvent).detail));
      element.shadowRoot!.querySelector<HTMLElement>('ha-expansion-panel [slot="header"]')!.click();
      expect(actions).toEqual([]);
    });

    it('does nothing without a tap_action or with action none', async () => {
      const actions = await renderWarning({ action: 'none' });
      element.shadowRoot!.querySelector<HTMLElement>('.headline')!.click();
      expect(actions).toEqual([]);
      expect(element.shadowRoot!.querySelector<HTMLElement>('ha-card')!.style.cursor).toBe('');
    });
  });

  describe('Rendering', () => {
    it('should render a title if provided', async () => {
      config.title = 'Current Warnings';
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;
      const cardHeader = element.shadowRoot?.querySelector('.card-header');
      expect(cardHeader?.textContent?.trim()).toBe('Current Warnings');
    });

    it('should render "No Warnings" when no entities are on', async () => {
      addQuietSources(hass);
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;
      const noWarnings = element.shadowRoot?.querySelector('.no-warnings');
      expect(noWarnings).not.toBeNull();
      expect(noWarnings?.textContent?.trim()).toBe('No Warnings');
    });

    it('should not render anything when hide_when_no_warnings is true and there are no warnings', async () => {
      config.hide_when_no_warnings = true;
      addQuietSources(hass);
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;
      // The card itself should be empty
      expect(element.shadowRoot?.querySelector('ha-card')).toBeNull();
    });

    it('should render with reduced opacity in edit mode when it would otherwise be hidden', async () => {
      config.hide_when_no_warnings = true;
      element.editMode = true; // Set edit mode directly
      addQuietSources(hass);

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const card = element.shadowRoot?.querySelector<HaCard>('ha-card');
      expect(card).not.toBeNull();
      expect(card?.style.opacity).toBe('0.5');
    });

    describe('when a source cannot be read', () => {
      const setState = (id: string, state: string) => (hass.states[id] = { state, attributes: {} });
      const mount = async (overrides: Partial<NinaDwdCardConfig> = {}) => {
        element.hass = hass;
        element.setConfig({ ...config, ...overrides });
        await element.updateComplete;
        return [...(element.shadowRoot?.querySelectorAll<HTMLElement>('.no-warnings') ?? [])];
      };

      beforeEach(() => addQuietSources(hass));

      it.each<[string, () => void, Partial<NinaDwdCardConfig>]>([
        ['a DWD sensor is unavailable', () => setState('sensor.berlin_current_warning_level', 'unavailable'), {}],
        ['a DWD sensor has no state', () => delete hass.states['sensor.berlin_advance_warning_level'], {}],
        ['the DWD device is gone', () => undefined, { dwd_device: 'deleted-device' }],
        ['no entity matches a NINA prefix', () => undefined, { nina_entity_prefix: 'binary_sensor.nina_warnugn' }],
        ['all NINA slots are unavailable', () => setState('binary_sensor.nina_warnung_1', 'unavailable'), {}],
      ])('should say so instead of "No Warnings" and stay visible: %s', async (_, breakSource, overrides) => {
        breakSource();
        const lines = await mount({ ...overrides, hide_when_no_warnings: true });

        expect(lines.map((line) => line.textContent?.trim())).toEqual(['Warning data unavailable']);
        expect(lines[0].getAttribute('style')).toContain('#5f6368');
        expect(element.getCardSize()).toBeGreaterThan(0);
      });

      it('should show the warnings of the other source as well', async () => {
        setState('sensor.berlin_current_warning_level', 'unavailable');
        hass.states['binary_sensor.nina_warnung_1'] = {
          state: 'on',
          attributes: { headline: 'Hochwasser', severity: 'Severe', start: hoursFromNow(-1) },
        };

        const lines = await mount();

        expect(element.shadowRoot?.querySelectorAll('.warning')).toHaveLength(1);
        expect(lines.map((line) => line.textContent?.trim())).toEqual(['Warning data unavailable']);
      });

      it('should not miss what the user left out', async () => {
        delete hass.entities['sensor.berlin_advance_warning_level'];
        delete hass.states['sensor.berlin_advance_warning_level'];
        setState('binary_sensor.nina_warnung_2', 'unavailable');

        expect((await mount()).map((line) => line.textContent?.trim())).toEqual(['No Warnings']);
        const dwdOnly = await mount({ nina_entity_prefix: undefined });
        expect(dwdOnly.map((line) => line.textContent?.trim())).toEqual(['No Warnings']);
      });
    });

    it('should render a NINA warning', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'NINA Test Warning',
          description: 'This is a test.',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;
      const warning = element.shadowRoot?.querySelector('.warning');
      expect(warning).not.toBeNull();
      expect(warning?.querySelector('.headline')?.textContent?.trim()).toBe('NINA Test Warning');
      expect(warning?.querySelector('.sender')?.textContent?.trim()).toBe('Source: Test Sender');
    });

    it('should render a DWD warning', async () => {
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_count: 1,
          warning_1_headline: 'DWD Test Warning',
          warning_1_description: 'This is a DWD test.',
          warning_1_level: 2,
          warning_1_start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;
      const warning = element.shadowRoot?.querySelector('.warning');
      expect(warning).not.toBeNull();
      expect(warning?.querySelector('.headline')?.textContent?.trim()).toBe('DWD Test Warning');
      expect(warning?.querySelector('.sender')?.textContent?.trim()).toBe('Source: Deutscher Wetterdienst');
    });

    // The entity id is the user's to rename; the registry's translation_key is not.
    it('should find renamed DWD sensors by their translation_key', async () => {
      hass.entities['sensor.dwd_home_current'] = {
        entity_id: 'sensor.dwd_home_current',
        device_id: 'mock-dwd-device',
        translation_key: 'current_warning_level',
      };
      hass.states['sensor.dwd_home_current'] = {
        state: '3',
        attributes: {
          warning_count: 1,
          warning_1_headline: 'Renamed Current Warning',
          warning_1_level: 3,
          warning_1_start: new Date().toISOString(),
        },
      };
      hass.entities['sensor.dwd_home_advance'] = {
        entity_id: 'sensor.dwd_home_advance',
        device_id: 'mock-dwd-device',
        translation_key: 'advance_warning_level',
      };
      hass.states['sensor.dwd_home_advance'] = {
        state: '2',
        attributes: {
          warning_count: 1,
          warning_1_headline: 'Renamed Advance Warning',
          warning_1_level: 2,
          warning_1_start: hoursFromNow(24),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;
      const headlines = [...(element.shadowRoot?.querySelectorAll('.warning .headline') ?? [])].map((h) =>
        h.textContent?.trim(),
      );
      expect(headlines).toEqual(['Renamed Current Warning', 'Renamed Advance Warning']);
    });

    it('should render a NINA warning without a start date', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Warning without start date',
          description: 'This is a test without a start date.',
          sender: 'Test Sender No-Date',
          severity: 'Minor',
          // no start attribute
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warning = element.shadowRoot?.querySelector('.warning');
      expect(warning).not.toBeNull();
      expect(warning?.querySelector('.headline')?.textContent?.trim()).toBe('Warning without start date');
      expect(warning?.querySelector('.sender')?.textContent?.trim()).toBe('Source: Test Sender No-Date');
    });

    it('should render the DWD map when configured', async () => {
      config.dwd_map_land = 'hes';
      // A DWD warning must be active for the map to be rendered.
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'DWD Map Test Warning',
          warning_1_start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const mapImage = element.shadowRoot?.querySelector<HTMLImageElement>('.map-image');
      expect(mapImage).not.toBeNull();
      expect(mapImage?.src).toContain('warnungen_gemeinde_map_hes.png');
    });

    it('should render the DWD region map when configured', async () => {
      config.dwd_map_type = 'region';
      config.dwd_map_land = 'SchilderD'; // Germany
      // A DWD warning must be active for the map to be rendered.
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'DWD Map Test Warning',
          warning_1_start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const mapImage = element.shadowRoot?.querySelector<HTMLImageElement>('.map-image');
      expect(mapImage).not.toBeNull();
      expect(mapImage?.src).toContain('warnstatus/SchilderD.jpg');
    });

    it('should render the map above the warnings when position is "above"', async () => {
      config.dwd_map_land = 'hes';
      config.dwd_map_position = 'above';
      // A DWD warning must be active for the map to be rendered.
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'DWD Map Test Warning',
          warning_1_start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const mapImage = element.shadowRoot?.querySelector<HTMLImageElement>('.map-image-standalone');
      expect(mapImage).not.toBeNull();
      expect(mapImage?.src).toContain('warnungen_gemeinde_map_hes.png');
      // Check that it's not the inline image
      expect(element.shadowRoot?.querySelector<HTMLImageElement>('.map-image')).toBeNull();
    });

    it('should render the map pin when coordinates are available', async () => {
      config.dwd_map_land = 'hes';
      config.dwd_map_position = 'above';
      config.map_pin_zone = 'zone.home';
      // A DWD warning must be active for the map to be rendered.
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'DWD Map Test Warning',
          warning_1_start: new Date().toISOString(),
        },
      };
      hass.states['zone.home'] = {
        state: 'zoning',
        attributes: {
          latitude: 50.1109,
          longitude: 8.6821,
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const pin = element.shadowRoot?.querySelector('.map-pin');
      expect(pin).not.toBeNull();
    });

    it('should render debug overlay when debug_mode is enabled', async () => {
      config.dwd_map_land = 'hes';
      config.dwd_map_position = 'above';
      config.debug_mode = true;
      // A DWD warning must be active for the map to be rendered.
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'DWD Map Test Warning',
          warning_1_start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const overlay = element.shadowRoot?.querySelector('.debug-overlay');
      expect(overlay).not.toBeNull();
      expect(overlay?.querySelectorAll('.debug-region').length).toBe(4);
    });

    it('should render instruction accordion when available', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'NINA Test Warning',
          description: 'This is a test.',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
          instruction: 'Stay inside.',
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const expansionPanel = element.shadowRoot?.querySelector('ha-expansion-panel');
      expect(expansionPanel).not.toBeNull();
      expect(expansionPanel?.textContent).toContain('Stay inside.');
    });

    it('starts the recommended actions collapsed unless expand_instructions is set', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { headline: 'NINA Test Warning', instruction: 'Stay inside.', start: new Date().toISOString() },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;
      const panel = () =>
        element.shadowRoot!.querySelector('ha-expansion-panel') as HTMLElement & { expanded: boolean };
      expect(panel().expanded).toBe(false);

      element.setConfig({ ...config, expand_instructions: true });
      await element.updateComplete;
      expect(panel().expanded).toBe(true);
    });

    it('should render instruction accordion with HTML elements unescaped', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'NINA Test Warning',
          description: 'This is a test.',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
          instruction: 'Stay inside.<br/>Wash hands.',
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const instructionDiv = element.shadowRoot?.querySelector('.instruction');
      expect(instructionDiv).not.toBeNull();
      expect(instructionDiv?.innerHTML).toContain('<br>');
    });

    it('should show the footer by default and hide it when hide_footer is true', async () => {
      // Setup a warning to ensure the footer has a chance to render
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'NINA Footer Test',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      element.hass = hass;

      // Test default behavior (footer visible)
      element.setConfig(config);
      await element.updateComplete;
      let footer = element.shadowRoot?.querySelector('.footer');
      expect(footer).not.toBeNull();
      expect(footer?.querySelector('.sender')?.textContent).toContain('Test Sender');

      // Test with hide_footer: true (footer hidden)
      const newConfig = { ...config, hide_footer: true };
      element.setConfig(newConfig);
      await element.updateComplete;
      footer = element.shadowRoot?.querySelector('.footer');
      expect(footer).toBeNull();
      expect(footer).toBeNull();
    });

    it('should open and close the lightbox when clicking the map', async () => {
      config.dwd_map_land = 'hes';
      config.dwd_map_position = 'above';

      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'DWD Map Test Warning',
          warning_1_start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      // Ensure map is rendered and not lightbox initially
      const mapContainer = element.shadowRoot?.querySelector('.map-container') as HTMLElement;
      expect(mapContainer).not.toBeNull();
      expect(element.shadowRoot?.querySelector('.lightbox')).toBeNull();

      // Click to open lightbox
      mapContainer.click();
      await element.updateComplete;

      const lightbox = element.shadowRoot?.querySelector('.lightbox') as HTMLElement;
      expect(lightbox).not.toBeNull();
      expect(lightbox.querySelector('img')).not.toBeNull();

      // Click to close lightbox
      lightbox.click();
      await element.updateComplete;

      expect(element.shadowRoot?.querySelector('.lightbox')).toBeNull();
    });

    it('opens the lightbox with Enter or Space on the map and closes it with Escape', async () => {
      config.dwd_map_land = 'hes';
      config.dwd_map_position = 'above';
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: { warning_1_headline: 'DWD Map Test Warning', warning_1_start: new Date().toISOString() },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const key = (el: Element, k: string) =>
        el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
      const mapContainer = element.shadowRoot!.querySelector('.map-container') as HTMLElement;
      expect(mapContainer.getAttribute('role')).toBe('button');
      expect(mapContainer.getAttribute('tabindex')).toBe('0');

      key(mapContainer, 'a');
      await element.updateComplete;
      expect(element.shadowRoot!.querySelector('.lightbox')).toBeNull();

      key(mapContainer, 'Enter');
      await element.updateComplete;
      const lightbox = element.shadowRoot!.querySelector('.lightbox') as HTMLElement;
      expect(lightbox.getAttribute('role')).toBe('dialog');
      expect(element.shadowRoot!.activeElement).toBe(lightbox);

      key(lightbox, 'Escape');
      await element.updateComplete;
      expect(element.shadowRoot!.querySelector('.lightbox')).toBeNull();

      key(element.shadowRoot!.querySelector('.map-container')!, ' ');
      await element.updateComplete;
      expect(element.shadowRoot!.querySelector('.lightbox')).not.toBeNull();
    });
  });

  describe('Incomplete Warnings', () => {
    it('should still render valid warnings when another warning has no headline', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          // no headline attribute at all
          description: 'A warning without a headline.',
          sender: 'Broken Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: {
          headline: 'Valid Warning',
          description: 'This one is fine.',
          sender: 'Test Sender',
          severity: 'Severe',
          start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const headlines = Array.from(element.shadowRoot?.querySelectorAll('.headline') || []).map((el) =>
        el.textContent?.trim(),
      );
      expect(headlines).toHaveLength(2);
      expect(headlines).toContain('Valid Warning');
    });

    it('should draw Unknown and missing severity in neutral grey, not the no-warnings green', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { headline: 'Unknown severity', sender: 'S', severity: 'Unknown', start: new Date().toISOString() },
      };
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: { headline: 'Missing severity', sender: 'S', start: new Date().toISOString() },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const styles = Array.from(element.shadowRoot?.querySelectorAll('.headline') || []).map(
        (el) => (el as HTMLElement).getAttribute('style') || '',
      );
      expect(styles).toHaveLength(2);
      for (const style of styles) {
        expect(style).toContain('#5f6368');
        expect(style).not.toContain('#2e7d32');
      }
    });

    it('should still render valid warnings when a NINA headline is a number', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          // Malformed: the integration reported a number instead of a string.
          headline: 42,
          description: 'A warning with a numeric headline.',
          sender: 'Broken Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: {
          headline: 'Valid Warning',
          description: 'This one is fine.',
          sender: 'Test Sender',
          severity: 'Severe',
          start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const headlines = Array.from(element.shadowRoot?.querySelectorAll('.headline') || []).map((el) =>
        el.textContent?.trim(),
      );
      expect(headlines).toHaveLength(2);
      expect(headlines).toContain('Valid Warning');
      // The malformed headline is treated as absent: the description takes its place.
      expect(headlines).toContain('A warning with a numeric headline.');
    });

    it('should still render valid warnings when a NINA headline is an array', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          // Malformed: the integration reported a list instead of a string.
          headline: ['Amtliche Warnung vor Sturm'],
          description: 'A warning with an array headline.',
          sender: 'Broken Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: {
          headline: 'Valid Warning',
          description: 'This one is fine.',
          sender: 'Test Sender',
          severity: 'Severe',
          start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const headlines = Array.from(element.shadowRoot?.querySelectorAll('.headline') || []).map((el) =>
        el.textContent?.trim(),
      );
      expect(headlines).toHaveLength(2);
      expect(headlines).toContain('Valid Warning');
      expect(headlines).toContain('A warning with an array headline.');
    });

    it('should still render valid warnings when a DWD headline is a number or an array', async () => {
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 7,
          warning_1_description: 'A DWD warning with a numeric headline.',
          warning_1_level: 1,
          warning_1_start: new Date().toISOString(),
          warning_2_headline: ['Amtliche Warnung vor Frost'],
          warning_2_description: 'A DWD warning with an array headline.',
          warning_2_level: 2,
          warning_2_start: new Date().toISOString(),
          warning_3_headline: 'Valid DWD Warning',
          warning_3_description: 'This one is fine.',
          warning_3_level: 3,
          warning_3_start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig({ type: 'custom:nina-dwd-card', dwd_device: 'mock-dwd-device' });
      await element.updateComplete;

      const headlines = Array.from(element.shadowRoot?.querySelectorAll('.headline') || []).map((el) =>
        el.textContent?.trim(),
      );
      expect(headlines).toHaveLength(3);
      expect(headlines).toContain('Valid DWD Warning');
      expect(headlines).toContain('A DWD warning with a numeric headline.');
      expect(headlines).toContain('A DWD warning with an array headline.');
    });

    it.each(['', null])('should still render the DWD warnings after one with the headline %j', async (headline) => {
      addQuietSources(hass);
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '3',
        attributes: {
          warning_count: 2,
          warning_1_headline: headline,
          warning_1_description: 'Es tritt leichter Frost auf.',
          warning_1_level: 1,
          warning_1_start: hoursFromNow(-1),
          warning_2_headline: 'UNWETTERWARNUNG vor ORKANBÖEN',
          warning_2_level: 3,
          warning_2_start: hoursFromNow(-1),
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const headlines = [...(element.shadowRoot?.querySelectorAll('.headline') ?? [])].map((h) =>
        h.textContent?.trim(),
      );
      expect(headlines).toEqual(['UNWETTERWARNUNG vor ORKANBÖEN', 'Es tritt leichter Frost auf.']);
    });

    it('should not hide a warning whose headline is malformed when a filter is configured', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 99,
          description: 'A warning with a numeric headline.',
          sender: 'Broken Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig({ ...config, hide_headlines_containing: ['hitze'] });
      await element.updateComplete;

      const headlines = Array.from(element.shadowRoot?.querySelectorAll('.headline') || []).map((el) =>
        el.textContent?.trim(),
      );
      expect(headlines).toEqual(['A warning with a numeric headline.']);
    });

    it('should fall back to the description when a warning has no headline', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: '   ',
          description: '<p>Heavy rain expected.</p>',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warning = element.shadowRoot?.querySelector('.warning');
      expect(warning?.querySelector('.headline')?.textContent?.trim()).toBe('Heavy rain expected.');
    });

    it('should render a generic headline when a warning carries neither headline nor description', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warning = element.shadowRoot?.querySelector('.warning');
      expect(warning).not.toBeNull();
      expect(warning?.querySelector('.headline')?.textContent?.trim()).toBe('Warning');
      expect(warning?.querySelector('.sender')?.textContent?.trim()).toBe('Source: Test Sender');
    });

    it('should render a headline-less warning when suppress_warning_text is enabled', async () => {
      config.suppress_warning_text = true;
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          description: 'Amtliche Warnung vor Sturm',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warning = element.shadowRoot?.querySelector('.warning');
      expect(warning?.querySelector('.headline')?.textContent?.trim()).toBe('Sturm');
    });

    it('should label the info button with the headline that is displayed', async () => {
      config.suppress_warning_text = true;
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          description: 'Amtliche Warnung vor Sturm',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warning = element.shadowRoot?.querySelector('.warning');
      const displayedHeadline = warning?.querySelector('.headline')?.textContent?.trim();
      const infoButton = warning?.querySelector('.info-button') as (HTMLElement & { label?: string }) | null;

      expect(displayedHeadline).toBe('Sturm');
      expect(infoButton?.label).toBe(`More info for ${displayedHeadline}`);
    });

    it('should label the info button with the translated headline', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Amtliche Warnung vor Sturm',
          description: 'Es stürmt.',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      hass.callService = vi.fn().mockResolvedValue({
        response: { data: { headline: 'Official storm warning', description: 'It is stormy.' } },
      });
      element.hass = hass;
      element.setConfig({ ...config, enable_translation: true, ai_entity_id: 'ai_task.test' });
      await element.updateComplete;
      await vi.waitFor(() => {
        const label = (element.shadowRoot?.querySelector('.info-button') as (HTMLElement & { label?: string }) | null)
          ?.label;
        expect(label).toBe('More info for Official storm warning');
      });
    });

    it('should render a warning without a description when description_max_length is set', async () => {
      config.description_max_length = 10;
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Warning without description',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warning = element.shadowRoot?.querySelector('.warning');
      expect(warning?.querySelector('.headline')?.textContent?.trim()).toBe('Warning without description');
      expect(warning?.querySelector('.description')?.textContent?.trim()).toBe('');
    });
  });

  describe('Filtering and Deduplication', () => {
    it('should show both NINA and DWD warnings even if NINA sender is DWD (if not exact duplicate)', async () => {
      // NINA warning from DWD
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'NINA-DWD Test Warning',
          sender: 'Deutscher Wetterdienst',
          start: new Date().toISOString(),
        },
      };
      // An active DWD warning with different headline
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: { warning_1_headline: 'DWD Test Warning', warning_1_start: new Date().toISOString() },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(2);
    });

    describe('ignore_nina_dwd', () => {
      beforeEach(() => {
        const start = new Date().toISOString();
        hass.states['binary_sensor.nina_warnung_1'] = {
          state: 'on',
          attributes: { headline: 'Coastal storm', sender: 'Deutscher Wetterdienst', severity: 'Extreme', start },
        };
        hass.states['binary_sensor.nina_warnung_2'] = {
          state: 'on',
          attributes: { headline: 'Other storm', sender: ' DWD ', severity: 'Severe', start },
        };
        hass.states['binary_sensor.nina_warnung_3'] = {
          state: 'on',
          attributes: { headline: 'Amtliche Warnung vor Bombenfund', sender: 'Feuerwehr', severity: 'Extreme', start },
        };
        hass.states['binary_sensor.nina_warnung_4'] = {
          state: 'on',
          attributes: { headline: 'Unknown sender', severity: 'Severe', start },
        };
        hass.entities['sensor.berlin_current_warning_level'] = { device_id: 'mock-dwd-device' };
        hass.states['sensor.berlin_current_warning_level'] = {
          state: '1',
          attributes: { warning_1_headline: 'Local storm', warning_1_level: 3, warning_1_start: start },
        };
      });

      const renderedHeadlines = () =>
        Array.from(element.shadowRoot?.querySelectorAll('.headline') || []).map((el) => el.textContent?.trim());

      it('keeps NINA DWD warnings by default and when explicitly disabled', async () => {
        element.hass = hass;
        element.setConfig(config);
        await element.updateComplete;
        expect(renderedHeadlines()).toContain('Coastal storm');
        expect(renderedHeadlines()).toContain('Other storm');

        element.setConfig({ ...config, ignore_nina_dwd: false });
        await element.updateComplete;
        expect(renderedHeadlines()).toContain('Coastal storm');
      });

      it('hides only DWD relays, keeping local weather, civil warnings and unknown senders', async () => {
        element.hass = hass;
        element.setConfig({ ...config, ignore_nina_dwd: true });
        await element.updateComplete;

        const headlines = renderedHeadlines();
        expect(headlines).not.toContain('Coastal storm');
        expect(headlines).not.toContain('Other storm');
        expect(headlines).toContain('Amtliche Warnung vor Bombenfund');
        expect(headlines).toContain('Unknown sender');
        expect(headlines).toContain('Local storm');
      });

      it('recognises a DWD relay by its id while the sender is missing', async () => {
        const start = new Date().toISOString();
        hass.states['binary_sensor.nina_warnung_1'] = {
          state: 'on',
          attributes: { id: 'dwd.2.49.0.0.276.0.DWD.PVW.1.MUL', headline: 'Coastal storm', start },
        };
        hass.states['binary_sensor.nina_warnung_4'] = {
          state: 'on',
          attributes: { id: 'lhp.LHP.SH.sh1', headline: 'Unknown sender', start },
        };
        element.hass = hass;
        element.setConfig({ ...config, ignore_nina_dwd: true });
        await element.updateComplete;

        const headlines = renderedHeadlines();
        expect(headlines).not.toContain('Coastal storm');
        expect(headlines).toContain('Unknown sender');
      });
    });

    it('should deduplicate identical warnings, prioritizing NINA', async () => {
      const startTime = new Date().toISOString();
      // NINA warning
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { headline: 'STURMBÖEN', sender: 'Civil Protection', start: startTime },
      };
      // DWD warning (duplicate)
      hass.entities['sensor.berlin_current_warning_level'] = { device_id: 'mock-dwd-device' };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: { warning_1_headline: 'STURMBÖEN', warning_1_start: startTime },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);
      expect(warnings?.[0].querySelector('.sender')?.textContent).toContain('Civil Protection');
    });

    it('should deduplicate warnings with different prefixes', async () => {
      const startTime = new Date().toISOString();
      // NINA warning with prefix
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { headline: 'Amtliche Warnung vor STURMBÖEN', sender: 'Civil Protection', start: startTime },
      };
      // DWD warning without prefix (or different prefix)
      hass.entities['sensor.berlin_current_warning_level'] = { device_id: 'mock-dwd-device' };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: { warning_1_headline: 'STURMBÖEN', warning_1_start: startTime },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);
    });

    it('should filter out warnings below the specified hide_on_level_below threshold', async () => {
      // Minor NINA warning (score 1)
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Minor Warning',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };
      // Moderate NINA warning (score 2)
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: {
          headline: 'Moderate Warning',
          severity: 'Moderate',
          start: new Date().toISOString(),
        },
      };
      // Severe DWD warning (score 3)
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'Severe DWD Warning',
          warning_1_level: 3,
          warning_1_start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig({ ...config, hide_on_level_below: 2 }); // Hide warnings with level < 2
      await element.updateComplete;

      const renderedHeadlines = Array.from(element.shadowRoot?.querySelectorAll('.headline') || []).map((el) =>
        el.textContent?.trim(),
      );

      expect(renderedHeadlines).toHaveLength(2);
      expect(renderedHeadlines).toContain('Severe DWD Warning');
      expect(renderedHeadlines).toContain('Moderate Warning');
      expect(renderedHeadlines).not.toContain('Minor Warning');
    });

    it('keeps NINA warnings with unknown or missing severity and accepts lowercase severity', async () => {
      const base = { state: 'on' };
      const start = new Date().toISOString();
      hass.states['binary_sensor.nina_warnung_1'] = {
        ...base,
        attributes: { headline: 'Unknown Severity', severity: 'Unknown', start },
      };
      hass.states['binary_sensor.nina_warnung_2'] = {
        ...base,
        attributes: { headline: 'Missing Severity', start },
      };
      hass.states['binary_sensor.nina_warnung_3'] = {
        ...base,
        attributes: { headline: 'Lowercase Severe', severity: 'severe', start },
      };
      hass.states['binary_sensor.nina_warnung_4'] = {
        ...base,
        attributes: { headline: 'Minor Warning', severity: 'Minor', start },
      };

      element.hass = hass;
      element.setConfig({ ...config, hide_on_level_below: 3 });
      await element.updateComplete;

      const headlines = Array.from(element.shadowRoot?.querySelectorAll('.headline') || []).map((el) =>
        el.textContent?.trim(),
      );
      expect(headlines).toContain('Unknown Severity');
      expect(headlines).toContain('Missing Severity');
      expect(headlines).toContain('Lowercase Severe');
      expect(headlines).not.toContain('Minor Warning');
    });

    describe('hide_headlines_containing', () => {
      beforeEach(() => {
        hass.states['binary_sensor.nina_warnung_1'] = {
          state: 'on',
          attributes: {
            headline: 'Amtliche WARNUNG vor extremer HITZE',
            severity: 'Extreme',
            start: new Date().toISOString(),
          },
        };
        hass.entities['sensor.berlin_current_warning_level'] = {
          entity_id: 'sensor.berlin_current_warning_level',
          device_id: 'mock-dwd-device',
        };
        hass.states['sensor.berlin_current_warning_level'] = {
          state: '1',
          attributes: {
            warning_1_headline: 'Amtliche Warnung vor STURMBÖEN',
            warning_1_level: 2,
            warning_1_start: new Date().toISOString(),
            warning_2_headline: 'Hitzewarnung',
            warning_2_level: 3,
            warning_2_start: new Date().toISOString(),
          },
        };
      });

      const renderedHeadlines = () =>
        Array.from(element.shadowRoot?.querySelectorAll('.headline') || []).map((el) => el.textContent?.trim());

      it('should hide NINA and DWD warnings whose headline contains a fragment', async () => {
        element.hass = hass;
        element.setConfig({ ...config, hide_headlines_containing: ['hitze'] });
        await element.updateComplete;

        expect(renderedHeadlines()).toEqual(['Amtliche Warnung vor STURMBÖEN']);
      });

      it('should hide a headline-less warning by the description shown in its place', async () => {
        hass.states['binary_sensor.nina_warnung_1'] = {
          state: 'on',
          attributes: {
            // No headline: the card displays the description as the headline, so the
            // filter has to match that same text.
            description: 'Extreme Hitze erwartet.',
            severity: 'Extreme',
            start: new Date().toISOString(),
          },
        };
        element.hass = hass;
        element.setConfig({ ...config, hide_headlines_containing: ['hitze'] });
        await element.updateComplete;

        expect(renderedHeadlines()).toEqual(['Amtliche Warnung vor STURMBÖEN']);
      });

      it('should ignore blank fragments so nothing is hidden by accident', async () => {
        element.hass = hass;
        element.setConfig({ ...config, hide_headlines_containing: ['', '   '] });
        await element.updateComplete;

        expect(renderedHeadlines()).toHaveLength(3);
      });

      it('should show the no-warnings text when every warning is hidden', async () => {
        element.hass = hass;
        element.setConfig({ ...config, hide_headlines_containing: ['Hitze', 'STURMBÖEN'] });
        await element.updateComplete;

        expect(renderedHeadlines()).toHaveLength(0);
        expect(element.shadowRoot?.querySelector('.no-warnings')).not.toBeNull();
      });
    });

    it('should merge warnings with identical content but different times', async () => {
      // Warning 1: Starts earlier
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Shared Headline',
          description: 'Same Description',
          sender: 'DWD',
          severity: 'Severe',
          start: '2026-01-08T17:00:00',
          expires: hoursFromNow(6),
        },
      };

      // Warning 2: Starts later, same content
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: {
          headline: 'Shared Headline',
          description: 'Same Description',
          sender: 'DWD',
          severity: 'Severe',
          start: '2026-01-08T21:00:00',
          expires: hoursFromNow(6),
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);

      // const timeText = warnings?.[0].querySelector('.time')?.textContent;
      // Should show start of first (17:00) and end of both (09:00)
      // Note: Implementation specific time format check might optionally go here if needed,
      // but count check verifies basic deduplication.
    });

    describe('DWD warnings with the same text', () => {
      const frost = (sensor: 'current' | 'advance', windows: [number, number][]) => {
        hass.states[`sensor.berlin_${sensor}_warning_level`] = {
          state: '1',
          attributes: Object.fromEntries(
            windows.flatMap(([start, end], i) => [
              [`warning_${i + 1}_headline`, 'Amtliche WARNUNG vor FROST'],
              [`warning_${i + 1}_description`, 'Es tritt mäßiger Frost auf.'],
              [`warning_${i + 1}_level`, 1],
              [`warning_${i + 1}_type`, 22],
              [`warning_${i + 1}_start`, hoursFromNow(start)],
              [`warning_${i + 1}_end`, hoursFromNow(end)],
            ]),
          ),
        };
      };
      const render = async (): Promise<DwdWarning[]> => {
        element.hass = hass;
        element.setConfig(config);
        await element.updateComplete;
        const card = element as unknown as {
          _collectWarnings(): Record<'dwdCurrentWarnings' | 'dwdAdvanceWarnings', DwdWarning[]>;
          _processWarnings(warnings: DwdWarning[]): DwdWarning[];
        };
        const { dwdCurrentWarnings, dwdAdvanceWarnings } = card._collectWarnings();
        const shown = card._processWarnings([...dwdCurrentWarnings, ...dwdAdvanceWarnings]);
        expect(element.shadowRoot?.querySelectorAll('.warning')).toHaveLength(shown.length);
        return shown;
      };

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        addQuietSources(hass);
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      it('should stay two warnings when their times are apart', async () => {
        frost('current', [[-1, 10]]);
        frost('advance', [[23, 34]]);

        const warnings = await render();

        expect(warnings.map((w) => [w.start, w.end])).toEqual([
          [hoursFromNow(-1), hoursFromNow(10)],
          [hoursFromNow(23), hoursFromNow(34)],
        ]);
      });

      it.each<[string, [number, number][], [number, number][]]>([
        ['touch', [[-1, 10]], [[10, 20]]],
        ['overlap', [[-1, 12]], [[10, 20]]],
        // The two current ones only touch once the advance one stands between them.
        [
          'are bridged by a third',
          [
            [-1, 5],
            [10, 20],
          ],
          [[5, 10]],
        ],
      ])('should be one warning when their times %s', async (_, current, advance) => {
        frost('current', current);
        frost('advance', advance);

        expect((await render()).map((w) => [w.start, w.end])).toEqual([[hoursFromNow(-1), hoursFromNow(20)]]);
      });
    });

    it('should show the later end time when NINA and DWD warnings are merged', async () => {
      const text = 'Amtliche WARNUNG vor FROST';
      const desc = 'Frost in der Nacht.';
      const start = hoursFromNow(1);
      const ninaEnd = hoursFromNow(5);
      const dwdEnd = hoursFromNow(6);
      const fmt = (iso: string) =>
        new Date(iso).toLocaleTimeString('de', { hour: '2-digit', minute: '2-digit', hour12: false });

      const setup = (nina: string, dwd: string) => {
        hass.states['binary_sensor.nina_warnung_1'] = {
          state: 'on',
          attributes: { headline: text, description: desc, sender: 'DWD', severity: 'Severe', start, expires: nina },
        };
        hass.entities['sensor.berlin_current_warning_level'] = {
          entity_id: 'sensor.berlin_current_warning_level',
          device_id: 'mock-dwd-device',
        };
        hass.states['sensor.berlin_current_warning_level'] = {
          state: '1',
          attributes: {
            warning_1_headline: text,
            warning_1_description: desc,
            warning_1_level: 2,
            warning_1_start: start,
            warning_1_end: dwd,
            warning_1_type: 1,
          },
        };
        element.hass = hass;
        element.setConfig(config);
      };

      setup(ninaEnd, dwdEnd);
      await element.updateComplete;
      let time = element.shadowRoot?.querySelector('.warning .time')?.textContent ?? '';
      expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(1);
      expect(time).toContain(fmt(dwdEnd));

      setup(dwdEnd, ninaEnd);
      await element.updateComplete;
      time = element.shadowRoot?.querySelector('.warning .time')?.textContent ?? '';
      expect(time).toContain(fmt(dwdEnd));
    });

    it('should NOT merge warnings with same headline but different description', async () => {
      // Warning 1
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Generic Headline',
          description: 'Description A',
          sender: 'DWD',
          start: new Date().toISOString(),
        },
      };

      // Warning 2
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: {
          headline: 'Generic Headline',
          description: 'Description B',
          sender: 'DWD',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(2);
    });

    it('should prioritize DWD source when merging NINA and DWD warnings', async () => {
      // Warning 1: NINA (no event/level)
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Shared Headline',
          description: 'Same Description',
          sender: 'DWD',
          start: '2026-01-08T17:00:00',
          expires: hoursFromNow(6),
        },
      };

      // Warning 2: DWD (has level/event) - treated as DWD warning
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'Shared Headline',
          warning_1_description: 'Same Description',
          warning_1_level: 2, // Marks it as DWD
          warning_1_start: '2026-01-08T18:00:00',
          warning_1_end: hoursFromNow(7),
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);
    });

    it('should merge warnings with same content even if formatting (line breaks, spaces) differs', async () => {
      // Warning 1: Simple formatting
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'SCHNEEFALL',
          description: 'Line A. Line B.',
          instruction: 'Action 1. Action 2.',
          start: new Date().toISOString(),
        },
      };

      // Warning 2: Different formatting (line breaks and extra spaces)
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: {
          headline: 'SCHNEEFALL',
          description: 'Line A.\nLine B.',
          instruction: 'Action 1.    Action 2. ',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);
    });

    it('should merge warnings with same content even if formatting (bullets vs semicolons) differs', async () => {
      // Warning 1: Uses semicolons
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'FROST',
          description: 'Description.',
          instruction: 'Action 1; Action 2; Action 3',
          start: new Date().toISOString(),
        },
      };

      // Warning 2: Uses bullets and newlines
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: {
          headline: 'FROST',
          description: 'Description.',
          instruction: 'Action 1\n · Action 2\n · Action 3',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);
    });

    it('should merge warnings with same content even if they have different periods/newlines (reproduction)', async () => {
      // Warning 1: NINA style from prompt
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Amtliche WARNUNG vor STRENGEM FROST',
          description:
            'Es tritt strenger Frost zwischen -8 °C und -13 °C auf. Vor allem bei Aufklaren über Schnee sinken die Temperaturen auf Werte bis -15 °C.',
          instruction:
            'Gefahr durch: \n · mögliche erhebliche Frostschäden\n · Unterkühlung bei längerem Aufenthalt im Freien\n · einfrierende Wasserleitungen\n\nHandlungsempfehlungen: \n · Frostschutzmaßnahmen ergreifen, z.B. Pflanzen abdecken oder Wasser aus Außenleitungen ablassen\n · längere Aufenthalte im Freien vermeiden',
          start: new Date().toISOString(),
        },
      };

      // Warning 2: DWD style from prompt
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'Amtliche WARNUNG vor STRENGEM FROST',
          warning_1_description:
            'Es tritt strenger Frost zwischen -8 °C und -13 °C auf. Vor allem bei Aufklaren über Schnee sinken die Temperaturen auf Werte bis -15 °C.',
          warning_1_instruction:
            'Gefahr durch: mögliche erhebliche Frostschäden; Unterkühlung bei längerem Aufenthalt im Freien; einfrierende Wasserleitungen. Handlungsempfehlungen: Frostschutzmaßnahmen ergreifen, z.B. Pflanzen abdecken oder Wasser aus Außenleitungen ablassen; längere Aufenthalte im Freien vermeiden',
          warning_1_level: 2,
          warning_1_start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);
    });

    it('should merge warnings with same content even if one contains HTML tags (like <br />)', async () => {
      // Warning 1: Contains HTML tags
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Amtliche WARNUNG vor extremer HITZE',
          description:
            'Am Sonntag wird eine extreme Wärmebelastung bis zu einer Höhe von 400m erwartet.<br/><br/>Am Montag wird eine extreme Wärmebelastung bis zu einer Höhe von 400m erwartet.<br/><br/>Heute ist der 4. Tag der Warnsituation in Folge.',
          start: new Date().toISOString(),
        },
      };

      // Warning 2: Plain text with spaces
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'Amtliche WARNUNG vor extremer HITZE',
          warning_1_description:
            'Am Sonntag wird eine extreme Wärmebelastung bis zu einer Höhe von 400m erwartet. Am Montag wird eine extreme Wärmebelastung bis zu einer Höhe von 400m erwartet. Heute ist der 4. Tag der Warnsituation in Folge.',
          warning_1_level: 2,
          warning_1_start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);
    });

    it('should render the map inside the warning when NINA and DWD warnings are merged and position is inside', async () => {
      config.dwd_map_land = 'hes';
      config.dwd_map_position = 'inside';

      // NINA warning
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Amtliche WARNUNG vor extremer HITZE',
          description: 'Am Sonntag wird eine extreme Wärmebelastung bis zu einer Höhe von 400m erwartet.',
          sender: 'Civil Protection',
          severity: 'Extreme',
          start: new Date().toISOString(),
          expires: hoursFromNow(3),
        },
      };

      // DWD warning (duplicate)
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'Amtliche WARNUNG vor extremer HITZE',
          warning_1_description: 'Am Sonntag wird eine extreme Wärmebelastung bis zu einer Höhe von 400m erwartet.',
          warning_1_level: 4,
          warning_1_start: new Date().toISOString(),
          warning_1_end: hoursFromNow(3),
          warning_1_type: 1,
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const mapContainer = element.shadowRoot?.querySelector('.warning .map-container');
      expect(mapContainer).not.toBeNull();
    });

    it('should NOT compare instructions if hide_instructions is enabled', async () => {
      // Warning 1
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Shared Headline',
          description: 'Same Description',
          instruction: 'Instruction A',
          start: new Date().toISOString(),
        },
      };

      // Warning 2
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: {
          headline: 'Shared Headline',
          description: 'Same Description',
          instruction: 'Instruction B',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig({ ...config, hide_instructions: true });
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);
    });
  });

  describe('Sorting', () => {
    it('should sort warnings by severity', async () => {
      // Minor NINA warning
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { headline: 'Minor Warning', severity: 'Minor', start: new Date().toISOString() },
      };
      // Severe DWD warning
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'Severe Warning',
          warning_1_level: 3,
          warning_1_start: new Date().toISOString(),
        },
      };
      // Extreme NINA warning
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: { headline: 'Extreme Warning', severity: 'Extreme', start: new Date().toISOString() },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const headlines = element.shadowRoot?.querySelectorAll('.headline');
      expect(headlines?.[0].textContent?.trim()).toBe('Extreme Warning');
      expect(headlines?.[1].textContent?.trim()).toBe('Severe Warning');
      expect(headlines?.[2].textContent?.trim()).toBe('Minor Warning');
    });
  });

  describe('Configuration Options', () => {
    it('should respect max_warnings limit', async () => {
      // Create 10 warnings
      for (let i = 1; i <= 10; i++) {
        hass.states[`binary_sensor.nina_warnung_${i}`] = {
          state: 'on',
          attributes: {
            headline: `Warning ${i}`,
            severity: 'Minor',
            start: new Date().toISOString(),
          },
        };
      }

      element.hass = hass;
      element.setConfig({ ...config, max_warnings: 3 });
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(3);
    });

    it('should apply color overrides', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Colored Warning',
          severity: 'Severe', // Default is red
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig({
        ...config,
        color_overrides: { severe: '#00ff00' }, // Override to green
      });
      await element.updateComplete;

      const headline = element.shadowRoot?.querySelector<HTMLElement>('.headline');
      // Check if the style attribute contains the overridden color
      // Note: styles might be normalized by the browser, so we check for the value
      expect(headline?.getAttribute('style')).toContain('color: #00ff00');
    });

    describe('theme-aware severity colours', () => {
      const luminance = (hex: string) => {
        const [r, g, b] = [1, 3, 5]
          .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
          .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const contrast = (a: string, b: string) => {
        const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
        return (x + 0.05) / (y + 0.05);
      };
      const levels = ['Minor', 'Moderate', 'Severe', 'Extreme'];

      const headlineColors = async (themeMode: 'light' | 'dark') => {
        const colors: string[] = [];
        for (const severity of levels) {
          hass.states['binary_sensor.nina_warnung_1'] = {
            state: 'on',
            attributes: { headline: severity, severity, start: new Date().toISOString() },
          };
          element.hass = hass;
          element.setConfig({ ...config, theme_mode: themeMode });
          await element.updateComplete;
          const style = element.shadowRoot?.querySelector<HTMLElement>('.headline')?.getAttribute('style') || '';
          colors.push(/color:\s*(#[0-9a-f]{6})/i.exec(style)![1]);
        }
        return colors;
      };

      it('uses a palette readable on a white card in light mode', async () => {
        const colors = await headlineColors('light');
        for (const c of colors) expect(contrast(c, '#ffffff')).toBeGreaterThanOrEqual(4.5);
      });

      it('uses a palette readable on a dark card in dark mode', async () => {
        const colors = await headlineColors('dark');
        for (const c of colors) expect(contrast(c, '#1c1c1c')).toBeGreaterThanOrEqual(4.5);
      });

      it('follows hass.themes.darkMode in auto mode', async () => {
        hass.themes = { ...(hass.themes || {}), darkMode: true };
        const dark = await headlineColors('dark');
        element.hass = hass;
        element.setConfig({ ...config });
        await element.updateComplete;
        const style = element.shadowRoot?.querySelector<HTMLElement>('.headline')?.getAttribute('style') || '';
        expect(style).toContain(dark[3]);
      });
    });

    it('should separate advance warnings when configured', async () => {
      // Current warning (DWD level)
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'Current Warning',
          warning_1_level: 1,
          warning_1_start: new Date().toISOString(),
        },
      };

      // Advance warning (DWD advance level)
      hass.entities['sensor.berlin_advance_warning_level'] = {
        entity_id: 'sensor.berlin_advance_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_advance_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'Advance Warning',
          warning_1_level: 1,
          warning_1_start: new Date(Date.now() + 86400000).toISOString(), // Tomorrow
        },
      };

      element.hass = hass;
      element.setConfig({ ...config, separate_advance_warnings: true });
      await element.updateComplete;

      const subHeaders = element.shadowRoot?.querySelectorAll('.sub-header');
      expect(subHeaders?.length).toBe(2);
      expect(subHeaders?.[0].textContent).toBe('Current Warnings');
      expect(subHeaders?.[1].textContent).toBe('Advance Warnings');

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(2);
    });
    it('should suppress "Amtliche Warnung vor" when configured', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Amtliche Warnung vor Sturm',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig({ ...config, suppress_warning_text: true });
      await element.updateComplete;

      const headline = element.shadowRoot?.querySelector('.headline');
      expect(headline?.textContent?.trim()).toBe('Sturm');
    });

    it('should suppress "Amtliche Unwetterwarnung vor" when configured', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Amtliche Unwetterwarnung vor Starkregen',
          severity: 'Severe',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig({ ...config, suppress_warning_text: true });
      await element.updateComplete;

      const headline = element.shadowRoot?.querySelector('.headline');
      expect(headline?.textContent?.trim()).toBe('Starkregen');
    });

    it('should show no description when hide_description is set', async () => {
      const common = { severity: 'Minor', start: new Date().toISOString() };
      const text = 'A long description that is longer than the maximum length.';
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { ...common, headline: 'Same headline', description: text, instruction: 'Stay inside.' },
      };
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: { ...common, headline: 'Same headline', description: 'Another warning.' },
      };
      hass.states['binary_sensor.nina_warnung_3'] = {
        state: 'on',
        attributes: { ...common, description: 'No headline, only this text.' },
      };

      element.hass = hass;
      element.setConfig({ ...config, hide_description: true, description_max_length: 10 });
      await element.updateComplete;

      const root = element.shadowRoot!;
      expect(root.querySelectorAll('.description, .expand-button')).toHaveLength(0);
      expect(root.querySelector('.instruction')?.textContent).toContain('Stay inside.');
      // Hiding the text neither merges two different warnings nor leaves one without a name.
      expect([...root.querySelectorAll('.headline')].map((h) => h.textContent?.trim())).toEqual([
        'Same headline',
        'Same headline',
        'No headline, only this text.',
      ]);
    });

    it('should truncate description when description_max_length is set', async () => {
      const longDescription = 'This is a very long description that should be truncated when the max length is set.';
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Test Warning',
          description: longDescription,
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig({ ...config, description_max_length: 30 });
      await element.updateComplete;

      const description = element.shadowRoot?.querySelector('.description');
      expect(description?.textContent).toContain('This is a very long descriptio...');
      expect(description?.textContent).toContain('Show more');
    });

    it('should toggle description expansion when "Show more/less" is clicked', async () => {
      const longDescription = 'This is a very long description that should be truncated when the max length is set.';
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Test Warning',
          description: longDescription,
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig({ ...config, description_max_length: 30 });
      await element.updateComplete;

      const description = element.shadowRoot?.querySelector('.description');
      const expandButton = description?.querySelector('.expand-button') as HTMLElement;
      expect(expandButton).not.toBeNull();
      // A real button, so Tab reaches it and Enter/Space activate it natively.
      expect(expandButton.tagName).toBe('BUTTON');
      expect(expandButton.getAttribute('aria-expanded')).toBe('false');
      expect(expandButton.textContent?.trim()).toBe('Show more');
      expect(description?.textContent).toContain('This is a very long descriptio...');

      // Click "Show more"
      expandButton.click();
      await element.updateComplete;

      expect(expandButton.textContent?.trim()).toBe('Show less');
      expect(expandButton.getAttribute('aria-expanded')).toBe('true');
      expect(description?.textContent).toContain(longDescription);
      expect(description?.textContent).not.toContain('...');

      // Click "Show less"
      expandButton.click();
      await element.updateComplete;

      expect(expandButton.textContent?.trim()).toBe('Show more');
      expect(description?.textContent).toContain('This is a very long descriptio...');
    });

    it('should apply custom font size when font_size is set', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Test Warning',
          description: 'Test description',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig({ ...config, font_size: 18 });
      await element.updateComplete;

      const card = element.shadowRoot?.querySelector<HaCard>('ha-card');
      expect(card?.getAttribute('style')).toContain('font-size: 18px');
    });
  });
  describe('Translation', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should call the translation service when enabled', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Original Headline',
          description: 'Original Description',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      const callServiceMock = vi.fn().mockResolvedValue({
        response: { data: { headline: 'Translated Headline', description: 'Translated Description' } },
      });
      hass.callService = callServiceMock as unknown as HomeAssistant['callService'];

      element.hass = hass;
      element.setConfig({
        ...config,
        enable_translation: true,
        translation_target: 'English',
      });
      await element.updateComplete;

      // Wait for async translation
      await vi.advanceTimersByTimeAsync(1500);
      await element.updateComplete;

      expect(callServiceMock).toHaveBeenCalledWith(
        'ai_task',
        'generate_data',
        expect.objectContaining({
          instructions: expect.stringContaining('Original Headline'),
          task_name: 'translate_warning',
        }),
        undefined,
        undefined,
        true,
      );

      const warning = element.shadowRoot?.querySelector('.warning');
      expect(warning?.querySelector('.headline')?.textContent?.trim()).toBe('Translated Headline');
      expect(warning?.querySelector('.description')?.textContent?.trim()).toBe('Translated Description');
    });

    it('should fallback to original text if translation fails', async () => {
      // Suppress console.error for this test since we're intentionally causing an error
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      hass.states['sensor.nina_warning_1'] = {
        state: 'on',
        attributes: {
          headline: 'Original Headline',
          description: 'Original Description',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      const callServiceMock = vi.fn().mockRejectedValue(new Error('Service failed'));
      hass.callService = callServiceMock as unknown as HomeAssistant['callService'];

      element.hass = hass;
      element.setConfig({
        type: 'custom:nina-dwd-card',
        nina_entity_prefix: 'sensor.nina_warning',
        enable_translation: true,
        translation_target: 'English',
      });
      await element.updateComplete;

      // Wait for async translation attempt
      await vi.advanceTimersByTimeAsync(1500);
      await element.updateComplete;

      expect(callServiceMock).toHaveBeenCalled();

      const warning = element.shadowRoot?.querySelector('.warning');
      expect(warning?.querySelector('.headline')?.textContent?.trim()).toBe('Original Headline');

      // Restore console.error
      consoleErrorSpy.mockRestore();
    });

    it('should find the JSON in a text answer', async () => {
      hass.states['sensor.nina_warning_1'] = {
        state: 'on',
        attributes: {
          headline: 'Original Headline',
          description: 'Original Description',
          sender: 'Test Sender',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      const callServiceMock = vi.fn().mockResolvedValue({
        response: {
          data: `Here you go:\n\`\`\`json\n${JSON.stringify({ headline: 'Nested Translated Headline' })}\n\`\`\``,
        },
      });
      hass.callService = callServiceMock as unknown as HomeAssistant['callService'];

      element.hass = hass;
      element.setConfig({
        ...NinaDwdCard.getStubConfig(),
        enable_translation: true,
        nina_entity_prefix: 'sensor.nina_warning',
      });

      await element.updateComplete;

      // Wait for async translation
      await vi.advanceTimersByTimeAsync(1500);
      await element.updateComplete;

      expect(callServiceMock).toHaveBeenCalled();

      const warning = element.shadowRoot?.querySelector('.warning');
      expect(warning?.innerHTML).toContain('Nested Translated Headline');
    });

    // Each call is a paid AI request, so a warning the card does not render must not cost one.
    it('should translate only the warnings the card renders', async () => {
      const warn = (headline: string, severity: string) => ({
        state: 'on',
        attributes: { headline, description: `${headline} text`, sender: 'S', severity, start: hoursFromNow(-1) },
      });
      hass.states['binary_sensor.nina_warnung_1'] = warn('Sturm', 'Severe');
      hass.states['binary_sensor.nina_warnung_2'] = warn('Hochwasser', 'Severe');
      hass.states['binary_sensor.nina_warnung_3'] = warn('Glätte', 'Minor');
      hass.states['binary_sensor.nina_warnung_4'] = warn('Nebel', 'Minor');

      const callServiceMock = vi.fn().mockResolvedValue({ response: { data: { headline: 'T', description: 'T' } } });
      hass.callService = callServiceMock as unknown as HomeAssistant['callService'];

      element.hass = hass;
      element.setConfig({ ...config, enable_translation: true, hide_on_level_below: 3, max_warnings: 1 });
      await element.updateComplete;
      // The calls run one after another, each racing its own timeout timer.
      await vi.runAllTimersAsync();

      const translated = callServiceMock.mock.calls.filter(([domain]) => domain === 'ai_task');
      expect(translated).toHaveLength(1);
      expect(element.shadowRoot?.querySelectorAll('.warning')).toHaveLength(1);
    });

    // A headline that is no text threw in render(), which froze the card, and the cache brought it back for a day.
    it('should not let a malformed translation, new or cached, stop the card', async () => {
      const warn = (headline: string) => ({
        state: 'on',
        attributes: { headline, description: 'Text', severity: 'Severe', start: hoursFromNow(-1) },
      });
      const headlines = () =>
        [...(element.shadowRoot?.querySelectorAll('.headline') ?? [])].map((h) => h.textContent?.trim());
      const bad = { headline: ['a', 'b'], description: 'Translated', instruction: 7 };
      hass.states['binary_sensor.nina_warnung_1'] = warn('Sturm');
      translationCache.set('English', 'Hochwasser|Text|', bad as never);
      hass.callService = vi.fn().mockResolvedValue({ response: { data: bad } }) as never;

      element.hass = hass;
      element.setConfig({ ...config, enable_translation: true });
      await element.updateComplete;
      await vi.runAllTimersAsync();
      expect(headlines()).toEqual(['Sturm']);

      element.hass = { ...hass, states: { ...hass.states, 'binary_sensor.nina_warnung_2': warn('Hochwasser') } };
      await element.updateComplete;
      await vi.runAllTimersAsync();
      expect(headlines()).toEqual(['Sturm', 'Hochwasser']);
      const descriptions = [...(element.shadowRoot?.querySelectorAll('.description') ?? [])];
      expect(descriptions.map((d) => d.textContent?.trim())).toEqual(['Translated', 'Translated']);
    });

    it('should pay once for a warning two cards show, and leave no timer behind', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { headline: 'Sturm', description: 'Text', severity: 'Severe', start: hoursFromNow(-1) },
      };
      const callService = vi.fn().mockResolvedValue({ response: { data: { headline: 'Storm' } } });
      hass.callService = callService as never;

      const second = document.createElement('nina-dwd-card') as NinaDwdCard;
      document.body.appendChild(second);
      for (const card of [element, second]) {
        card.hass = hass;
        card.setConfig({ ...config, enable_translation: true });
      }
      await element.updateComplete;
      await second.updateComplete;
      await vi.advanceTimersByTimeAsync(1500);

      expect(callService).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      for (const card of [element, second]) {
        expect(card.shadowRoot?.querySelector('.headline')?.textContent?.trim()).toBe('Storm');
      }
      second.remove();
    });

    // Each card used to keep its own copy and write it whole, so the last write dropped the other card's.
    it('should keep the cached translations of two cards on one page', async () => {
      const warn = (headline: string) => ({
        state: 'on',
        attributes: {
          headline,
          description: `${headline} text`,
          sender: 'S',
          severity: 'Severe',
          start: hoursFromNow(-1),
        },
      });
      hass.states['binary_sensor.nina_warnung_1'] = warn('Sturm');
      hass.states['binary_sensor.nina_zwei_1'] = warn('Hochwasser');
      hass.callService = vi.fn().mockResolvedValue({
        response: { data: { headline: 'T', description: 'T' } },
      }) as unknown as HomeAssistant['callService'];

      const second = document.createElement('nina-dwd-card') as NinaDwdCard;
      document.body.appendChild(second);
      element.hass = hass;
      second.hass = hass;
      element.setConfig({ ...config, enable_translation: true });
      second.setConfig({ ...config, nina_entity_prefix: 'binary_sensor.nina_zwei', enable_translation: true });
      await element.updateComplete;
      await second.updateComplete;
      await vi.runAllTimersAsync();
      document.body.removeChild(second);

      const stored = JSON.parse(localStorage.getItem('nina_dwd_translations') || '{}');
      expect(Object.keys(stored.English ?? {})).toHaveLength(2);
    });
  });

  describe('mark as seen', () => {
    afterEach(() => localStorage.clear());

    const lastHour = hoursFromNow(-1);
    const render = async (card: NinaDwdCard, start = lastHour) => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          id: 'w1',
          headline: 'Sturmböen',
          description: 'Es treten Sturmböen auf.',
          severity: 'Moderate',
          start,
        },
      };
      card.hass = hass;
      card.setConfig(config);
      await card.updateComplete;
      return card.shadowRoot!;
    };

    it('folds a warning to one line and keeps it folded after a reload', async () => {
      const root = await render(element);
      root.querySelector<HTMLElement>('.seen-button')!.click();
      await element.updateComplete;
      expect(root.querySelector('.warning')).toBeNull();
      expect(root.querySelector('.seen-line .seen-headline')?.textContent?.trim()).toBe('Sturmböen');

      const reloaded = document.createElement('nina-dwd-card') as NinaDwdCard;
      document.body.appendChild(reloaded);
      const reloadedRoot = await render(reloaded);
      expect(reloadedRoot.querySelector('.seen-line')).not.toBeNull();
      reloaded.remove();
    });

    it('shows a new warning with the same text in full', async () => {
      const root = await render(element);
      root.querySelector<HTMLElement>('.seen-button')!.click();
      await element.updateComplete;

      const later = document.createElement('nina-dwd-card') as NinaDwdCard;
      document.body.appendChild(later);
      const laterRoot = await render(later, hoursFromNow(-0.1));
      expect(laterRoot.querySelector('.seen-line')).toBeNull();
      expect(laterRoot.querySelector('.warning .description')?.textContent).toContain('Es treten Sturmböen auf.');
      later.remove();
    });

    it('unfolds the warning when the line is tapped', async () => {
      const root = await render(element);
      root.querySelector<HTMLElement>('.seen-button')!.click();
      await element.updateComplete;
      root.querySelector<HTMLElement>('.seen-line')!.click();
      await element.updateComplete;
      expect(root.querySelector('.warning .description')?.textContent).toContain('Es treten Sturmböen auf.');
      expect(JSON.parse(localStorage.getItem('nina-dwd-card-seen')!)).toEqual([]);
    });

    it('ignores storage it cannot read', async () => {
      localStorage.setItem('nina-dwd-card-seen', '{broken');
      const fresh = document.createElement('nina-dwd-card') as NinaDwdCard;
      document.body.appendChild(fresh);
      const root = await render(fresh);
      expect(root.querySelector('.warning')).not.toBeNull();
      fresh.remove();
    });
  });

  describe('Theme Modes', () => {
    it('should apply .mode-light class when theme_mode is light', async () => {
      element.hass = hass;
      element.setConfig({ ...config, theme_mode: 'light' });
      await element.updateComplete;

      const card = element.shadowRoot?.querySelector('ha-card');
      expect(card?.classList.contains('mode-light')).toBe(true);
      expect(card?.classList.contains('mode-dark')).toBe(false);
    });

    it('should apply .mode-dark class when theme_mode is dark', async () => {
      element.hass = hass;
      element.setConfig({ ...config, theme_mode: 'dark' });
      await element.updateComplete;

      const card = element.shadowRoot?.querySelector('ha-card');
      expect(card?.classList.contains('mode-dark')).toBe(true);
      expect(card?.classList.contains('mode-light')).toBe(false);
    });

    it('should not apply mode classes when theme_mode is auto', async () => {
      // theme_mode: 'auto' is the default in getStubConfig, but let's be explicit
      element.hass = hass;
      element.setConfig({ ...config, theme_mode: 'auto' });
      await element.updateComplete;

      const card = element.shadowRoot?.querySelector('ha-card');
      expect(card?.classList.contains('mode-light')).toBe(false);
      expect(card?.classList.contains('mode-dark')).toBe(false);
    });

    it('should apply mode class to lightbox', async () => {
      config.dwd_map_land = 'hes';
      config.dwd_map_position = 'above';
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'DWD Map Test Warning',
          warning_1_start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig({ ...config, theme_mode: 'dark' });
      await element.updateComplete;

      // Open lightbox
      const mapContainer = element.shadowRoot?.querySelector('.map-container') as HTMLElement;
      mapContainer.click();
      await element.updateComplete;

      const lightbox = element.shadowRoot?.querySelector('.lightbox');
      expect(lightbox?.classList.contains('mode-dark')).toBe(true);
    });

    it('should not apply mode class to lightbox when theme_mode is auto', async () => {
      config.dwd_map_land = 'hes';
      config.dwd_map_position = 'above';
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'DWD Map Test Warning',
          warning_1_start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig({ ...config, theme_mode: 'auto' });
      await element.updateComplete;

      // Open lightbox
      const mapContainer = element.shadowRoot?.querySelector('.map-container') as HTMLElement;
      mapContainer.click();
      await element.updateComplete;

      const lightbox = element.shadowRoot?.querySelector('.lightbox');
      expect(lightbox?.classList.contains('mode-dark')).toBe(false);
      expect(lightbox?.classList.contains('mode-light')).toBe(false);
    });
  });

  describe('Multiple NINA Warning Areas', () => {
    it('should accept an array of prefixes in setConfig', () => {
      const arrayConfig = {
        ...config,
        nina_entity_prefix: ['binary_sensor.nina_warnung_karlsruhe', 'binary_sensor.nina_warnung_baden_baden'],
      };
      expect(() => element.setConfig(arrayConfig)).not.toThrow();
    });

    it('should retrieve warnings from multiple prefixes', async () => {
      const arrayConfig = {
        ...config,
        nina_entity_prefix: ['binary_sensor.nina_warnung_1', 'binary_sensor.nina_warnung_2'],
      };

      hass.states['binary_sensor.nina_warnung_1_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-1',
          headline: 'Karlsruhe Warning',
          description: 'Rain warning.',
          sender: 'DWD',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      hass.states['binary_sensor.nina_warnung_2_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-2',
          headline: 'Baden-Baden Warning',
          description: 'Wind warning.',
          sender: 'DWD',
          severity: 'Moderate',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(arrayConfig);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(2);

      const headlines = Array.from(warnings || []).map((w) => w.querySelector('.headline')?.textContent?.trim());
      expect(headlines).toContain('Karlsruhe Warning');
      expect(headlines).toContain('Baden-Baden Warning');
    });

    it('should deduplicate warnings from overlapping prefixes', async () => {
      const arrayConfig = {
        ...config,
        nina_entity_prefix: ['binary_sensor.nina_warnung_1', 'binary_sensor.nina_warnung_2'],
      };

      // Both entities report the exact same warning ID
      hass.states['binary_sensor.nina_warnung_1_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-shared',
          headline: 'Karlsruhe Warning',
          description: 'Rain warning.',
          sender: 'DWD',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      hass.states['binary_sensor.nina_warnung_2_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-shared',
          headline: 'Karlsruhe Warning',
          description: 'Rain warning.',
          sender: 'DWD',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(arrayConfig);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);
    });

    it('should show the area name per warning when show_nina_area is enabled', async () => {
      const arrayConfig = {
        ...config,
        nina_entity_prefix: ['binary_sensor.nina_warnung_1', 'binary_sensor.nina_warnung_2'],
        show_nina_area: true,
      };

      hass.states['binary_sensor.nina_warnung_1_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-1',
          friendly_name: 'Karlsruhe (Stadt) Warnung 1',
          headline: 'Karlsruhe Warning',
          description: 'Rain warning.',
          sender: 'DWD',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      hass.states['binary_sensor.nina_warnung_2_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-2',
          friendly_name: 'Baden-Baden Warnung 1',
          headline: 'Baden-Baden Warning',
          description: 'Wind warning.',
          sender: 'DWD',
          severity: 'Moderate',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(arrayConfig);
      await element.updateComplete;

      const areas = Array.from(element.shadowRoot?.querySelectorAll('.area-chip') || []).map((a) =>
        a.textContent?.trim(),
      );
      expect(areas).toEqual(expect.arrayContaining(['Karlsruhe (Stadt)', 'Baden-Baden']));
    });

    it('should not show area names by default', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-1',
          friendly_name: 'Karlsruhe Warnung 1',
          headline: 'Karlsruhe Warning',
          description: 'Rain warning.',
          sender: 'DWD',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      expect(element.shadowRoot?.querySelector('.areas')).toBeNull();
    });

    it('should list all areas of a warning reported by several prefixes', async () => {
      const arrayConfig = {
        ...config,
        nina_entity_prefix: ['binary_sensor.nina_warnung_1', 'binary_sensor.nina_warnung_2'],
        show_nina_area: true,
      };

      // Both entities report the exact same warning ID for different areas
      hass.states['binary_sensor.nina_warnung_1_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-shared',
          friendly_name: 'Karlsruhe Warnung 1',
          headline: 'Shared Warning',
          description: 'Rain warning.',
          sender: 'DWD',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      hass.states['binary_sensor.nina_warnung_2_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-shared',
          friendly_name: 'Baden-Baden Warnung 1',
          headline: 'Shared Warning',
          description: 'Rain warning.',
          sender: 'DWD',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(arrayConfig);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);
      const chips = Array.from(warnings?.[0].querySelectorAll('.area-chip') || []).map((c) => c.textContent?.trim());
      expect(chips).toEqual(['Karlsruhe', 'Baden-Baden']);
    });

    describe('area chips as device links', () => {
      const renderShared = async (isAdmin: boolean) => {
        for (const [n, town] of [
          [1, 'Karlsruhe'],
          [2, 'Baden-Baden'],
        ] as const) {
          hass.states[`binary_sensor.nina_warnung_${n}_1`] = {
            state: 'on',
            attributes: {
              id: 'warning-shared',
              friendly_name: `${town} Warnung 1`,
              headline: 'Shared Warning',
              severity: 'Minor',
              start: new Date().toISOString(),
            },
          };
          hass.entities[`binary_sensor.nina_warnung_${n}_1`] = { platform: 'nina', device_id: `device-${n}` };
        }
        (hass as unknown as { user: unknown }).user = { is_admin: isAdmin };
        element.hass = hass;
        element.setConfig({
          ...config,
          nina_entity_prefix: ['binary_sensor.nina_warnung_1', 'binary_sensor.nina_warnung_2'],
          show_nina_area: true,
        });
        await element.updateComplete;
        return Array.from(element.shadowRoot!.querySelectorAll<HTMLElement>('.area-chip'));
      };

      it('links every area of a merged warning to its own device for admins', async () => {
        const chips = await renderShared(true);
        expect(chips.map((c) => [c.tagName, c.textContent?.trim(), c.getAttribute('href')])).toEqual([
          ['A', 'Karlsruhe', '/config/devices/device/device-1'],
          ['A', 'Baden-Baden', '/config/devices/device/device-2'],
        ]);
      });

      it('opens the device page inside the frontend', async () => {
        const chips = await renderShared(true);
        const changed = vi.fn();
        window.addEventListener('location-changed', changed);
        chips[1].click();
        window.removeEventListener('location-changed', changed);
        expect(window.location.pathname).toBe('/config/devices/device/device-2');
        expect(changed).toHaveBeenCalledOnce();
        history.replaceState(null, '', '/');
      });

      it('keeps plain chips for users who cannot open a device page', async () => {
        const chips = await renderShared(false);
        expect(chips.map((c) => c.tagName)).toEqual(['SPAN', 'SPAN']);
      });
    });

    it('should shorten the district and state suffix but keep it in the tooltip', async () => {
      const prefixConfig = {
        ...config,
        nina_entity_prefix: 'binary_sensor.warning_battenberg',
        show_nina_area: true,
      };

      hass.states['binary_sensor.warning_battenberg_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-1',
          friendly_name: 'Battenberg (Eder), Stadt (Waldeck-Frankenberg - Hessen) Warning 1',
          headline: 'Gefahreninformation',
          description: 'Schutzzonen ASP.',
          sender: 'DE-HE-KB-W195',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(prefixConfig);
      await element.updateComplete;

      const chip = element.shadowRoot?.querySelector('.area-chip');
      expect(chip?.textContent?.trim()).toBe('Battenberg (Eder), Stadt');
      expect(chip?.getAttribute('title')).toBe('Battenberg (Eder), Stadt (Waldeck-Frankenberg - Hessen)');
    });

    it('should take the area from the device name, whatever the server language', async () => {
      // A Dutch install names the slot "Waarschuwing 1", which no suffix list knows.
      const prefix = 'binary_sensor.aachen_stadt_aachen_stadteregion_nordrhein_westfalen_waarschuwing';
      hass.states[`${prefix}_1`] = {
        state: 'on',
        attributes: {
          id: 'warning-1',
          friendly_name: 'Aachen, Stadt (Aachen, Städteregion - Nordrhein-Westfalen) Waarschuwing 1',
          headline: 'Amtliche WARNUNG vor STURMBÖEN',
          description: 'Es treten Sturmböen auf.',
          sender: 'Deutscher Wetterdienst',
          severity: 'Moderate',
          start: new Date().toISOString(),
        },
      };
      hass.entities = { ...hass.entities, [`${prefix}_1`]: { platform: 'nina', device_id: 'aachen' } };
      hass.devices = {
        ...hass.devices,
        aachen: { name: 'Aachen, Stadt (Aachen, Städteregion - Nordrhein-Westfalen)' },
      };

      element.hass = hass;
      element.setConfig({ ...config, nina_entity_prefix: prefix, show_nina_area: true });
      await element.updateComplete;

      const chip = element.shadowRoot?.querySelector('.area-chip');
      expect(chip?.textContent?.trim()).toBe('Aachen, Stadt');
      expect(chip?.getAttribute('title')).toBe('Aachen, Stadt (Aachen, Städteregion - Nordrhein-Westfalen)');
    });

    it('should fall back to the prefix when the entity has no friendly name', async () => {
      const prefixConfig = {
        ...config,
        nina_entity_prefix: 'binary_sensor.nina_warnung_karlsruhe',
        show_nina_area: true,
      };

      hass.states['binary_sensor.nina_warnung_karlsruhe_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-1',
          headline: 'Karlsruhe Warning',
          description: 'Rain warning.',
          sender: 'DWD',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(prefixConfig);
      await element.updateComplete;

      expect(element.shadowRoot?.querySelector('.areas')?.textContent?.trim()).toBe('Karlsruhe');
    });

    it('should remain backwards compatible with a string prefix', async () => {
      const stringConfig = {
        ...config,
        nina_entity_prefix: 'binary_sensor.nina_warnung_1',
      };

      hass.states['binary_sensor.nina_warnung_1_1'] = {
        state: 'on',
        attributes: {
          id: 'warning-1',
          headline: 'Karlsruhe Warning',
          description: 'Rain warning.',
          sender: 'DWD',
          severity: 'Minor',
          start: new Date().toISOString(),
        },
      };

      element.hass = hass;
      element.setConfig(stringConfig);
      await element.updateComplete;

      const warnings = element.shadowRoot?.querySelectorAll('.warning');
      expect(warnings?.length).toBe(1);
      expect(warnings?.[0].querySelector('.headline')?.textContent?.trim()).toBe('Karlsruhe Warning');
    });
  });

  describe('Expired warnings', () => {
    const activeWarning = {
      headline: 'Amtliche WARNUNG vor STURM',
      description: 'Es treten Sturmböen auf.',
      sender: 'Deutscher Wetterdienst',
      severity: 'Severe',
    };

    it('should not render a NINA warning that has already expired', async () => {
      // The finding: a warning whose `expires` was two hours in the past was
      // still on the card, because the integration only polls every 5 minutes.
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { ...activeWarning, start: hoursFromNow(-8), expires: hoursFromNow(-2) },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(0);
      expect(element.shadowRoot?.querySelector('.no-warnings')).not.toBeNull();
    });

    it('should not render a DWD warning whose end time has passed', async () => {
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'Amtliche WARNUNG vor FROST',
          warning_1_description: 'Es tritt Frost auf.',
          warning_1_level: 2,
          warning_1_start: hoursFromNow(-9),
          warning_1_end: hoursFromNow(-3),
        },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(0);
    });

    it('should keep running warnings and warnings without an end time', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { ...activeWarning, start: hoursFromNow(-1), expires: hoursFromNow(5) },
      };
      hass.states['binary_sensor.nina_warnung_2'] = {
        state: 'on',
        attributes: { ...activeWarning, headline: 'Amtliche WARNUNG vor HOCHWASSER', start: hoursFromNow(-1) },
      };

      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(2);
    });

    it('should keep expired warnings when hide_expired is disabled', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { ...activeWarning, start: hoursFromNow(-8), expires: hoursFromNow(-2) },
      };

      element.hass = hass;
      element.setConfig({ ...config, hide_expired: false });
      await element.updateComplete;

      expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(1);
    });

    it('should drop a warning by itself once its end time passes', async () => {
      vi.useFakeTimers();
      try {
        hass.states['binary_sensor.nina_warnung_1'] = {
          state: 'on',
          attributes: { ...activeWarning, start: hoursFromNow(-1), expires: hoursFromNow(1) },
        };

        element.hass = hass;
        element.setConfig(config);
        await element.updateComplete;
        expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(1);

        // No new `hass` object, no state change - only time passing.
        await vi.advanceTimersByTimeAsync(61 * 60 * 1000);
        await element.updateComplete;

        expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    // Switching Lovelace views detaches and re-attaches the card. The detach
    // clears the timer, and the re-attach does not re-render, so nothing else
    // would ever schedule it again.
    it('should drop a warning by itself after the card was re-attached', async () => {
      vi.useFakeTimers();
      try {
        hass.states['binary_sensor.nina_warnung_1'] = {
          state: 'on',
          attributes: { ...activeWarning, start: hoursFromNow(-1), expires: hoursFromNow(1) },
        };

        element.hass = hass;
        element.setConfig(config);
        await element.updateComplete;
        expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(1);

        element.remove();
        document.body.appendChild(element);
        await element.updateComplete;

        await vi.advanceTimersByTimeAsync(61 * 60 * 1000);
        await element.updateComplete;

        expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    // `updated()` re-walks the warnings, which only a `hass` or config change
    // can have changed - a render caused by the lightbox opening must not.
    it('should not re-walk the warnings when only the view state changes', async () => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: { ...activeWarning, start: hoursFromNow(-1), expires: hoursFromNow(5) },
      };

      element.hass = hass;
      element.setConfig({ ...config, dwd_map_land: 'hes' });
      await element.updateComplete;

      const internals = element as unknown as { _collectWarnings: () => unknown; _showLargeMap: boolean };
      const spy = vi.spyOn(internals, '_collectWarnings');

      internals._showLargeMap = true;
      await element.updateComplete;

      // Once, from `render()`.
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });

  describe('Home Assistant card API', () => {
    it('should report a card size that grows with the number of warnings', async () => {
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;
      const emptySize = element.getCardSize();
      expect(emptySize).toBeGreaterThan(0);

      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Amtliche WARNUNG vor STURM',
          description: 'Es treten Sturmböen auf.',
          severity: 'Severe',
          start: hoursFromNow(-1),
          expires: hoursFromNow(5),
        },
      };
      element.hass = { ...hass };
      await element.updateComplete;

      expect(element.getCardSize()).toBeGreaterThan(emptySize);
    });

    // The separate view slices the current and the advance list to
    // `max_warnings` each, so the reported size has to count them the same way.
    it('should report the size of both lists with separate_advance_warnings', async () => {
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.entities['sensor.berlin_advance_warning_level'] = {
        entity_id: 'sensor.berlin_advance_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '2',
        attributes: {
          warning_1_headline: 'Amtliche WARNUNG vor STURM',
          warning_1_level: 2,
          warning_1_start: hoursFromNow(-1),
          warning_1_end: hoursFromNow(5),
        },
      };
      hass.states['sensor.berlin_advance_warning_level'] = {
        state: '2',
        attributes: {
          warning_1_headline: 'Vorabinformation FROST',
          warning_1_level: 2,
          warning_1_start: hoursFromNow(20),
          warning_1_end: hoursFromNow(30),
        },
      };

      element.hass = hass;
      element.setConfig({
        type: 'custom:nina-dwd-card',
        dwd_device: 'mock-dwd-device',
        separate_advance_warnings: true,
        max_warnings: 1,
      });
      await element.updateComplete;

      const rendered = element.shadowRoot?.querySelectorAll('.warning').length ?? 0;
      expect(rendered).toBe(2);
      expect(element.getCardSize()).toBe(rendered * 3);
    });

    // Nothing is rendered, so claiming a row leaves a phantom gap in masonry.
    it('should report no size when the card hides itself', async () => {
      addQuietSources(hass);
      element.hass = hass;
      element.setConfig({
        type: 'custom:nina-dwd-card',
        nina_entity_prefix: ['binary_sensor.nina_warnung'],
        hide_when_no_warnings: true,
      });
      await element.updateComplete;

      expect(element.shadowRoot?.querySelector('ha-card')).toBeNull();
      expect(element.getCardSize()).toBe(0);
    });

    it('should report a card size before a configuration is set', () => {
      expect(element.getCardSize()).toBeGreaterThan(0);
    });

    it('should report grid options for the sections layout', () => {
      expect(element.getGridOptions()).toEqual({ columns: 'full', min_columns: 4, rows: 'auto' });
    });

    it('should offer a stub config the card itself accepts', () => {
      hass.states['binary_sensor.nina_warnung_1'] = { state: 'off', attributes: {} };

      const stub = NinaDwdCard.getStubConfig(hass);

      expect(stub.nina_entity_prefix).toEqual(['binary_sensor.nina_warnung']);
      expect(() => element.setConfig(stub)).not.toThrow();
    });

    it('should not write defaults into the stub config', () => {
      const stub = NinaDwdCard.getStubConfig(hass);

      // Only what the user actually has to configure ends up in their YAML.
      expect(Object.keys(stub)).toEqual(['type']);
    });

    // `getStubConfig` and `getEntitySuggestion` are the two picker entry points
    // and used to disagree: the suggestion matched `sensor.nina_*`, which the
    // integration does not create, so a NINA entity never produced one.
    it('should suggest a config for a NINA warning slot entity', () => {
      const registration = (
        window.customCards as Array<{
          type: string;
          getEntitySuggestion?: (
            hass: HomeAssistant,
            entityId: string,
          ) => { config: NinaDwdCardConfig } | null | undefined;
        }>
      ).find((card) => card.type === 'nina-dwd-card');

      expect(registration?.getEntitySuggestion?.(hass, 'binary_sensor.warning_berlin_2')?.config).toEqual({
        type: 'custom:nina-dwd-card',
        nina_entity_prefix: ['binary_sensor.warning_berlin'],
      });
      // The stub built from the same entity agrees with it.
      expect(NinaDwdCard.getStubConfig(undefined, ['binary_sensor.warning_berlin_1']).nina_entity_prefix).toEqual([
        'binary_sensor.warning_berlin',
      ]);
      expect(registration?.getEntitySuggestion?.(hass, 'sensor.something_else')).toBeNull();
    });

    it('should suggest a config for a renamed DWD sensor by its translation_key', () => {
      const registration = (
        window.customCards as Array<{
          type: string;
          getEntitySuggestion?: (
            hass: HomeAssistant,
            entityId: string,
          ) => { config: NinaDwdCardConfig } | null | undefined;
        }>
      ).find((card) => card.type === 'nina-dwd-card');
      hass.entities['sensor.dwd_home_current'] = {
        entity_id: 'sensor.dwd_home_current',
        device_id: 'dwd-device',
        translation_key: 'current_warning_level',
      };

      expect(registration?.getEntitySuggestion?.(hass, 'sensor.dwd_home_current')?.config).toEqual({
        type: 'custom:nina-dwd-card',
        dwd_device: 'dwd-device',
      });
    });

    it('should reject an empty configuration in English, before hass is set', () => {
      const fresh = document.createElement('nina-dwd-card') as NinaDwdCard;

      expect(() => fresh.setConfig(undefined as unknown as NinaDwdCardConfig)).toThrow('Invalid configuration');
    });

    it('should detect the NINA prefix from the entity ids the picker offers', () => {
      const stub = NinaDwdCard.getStubConfig(undefined, [
        'sensor.something_else',
        'binary_sensor.warning_berlin_1',
        'binary_sensor.warning_berlin_2',
      ]);

      expect(stub.nina_entity_prefix).toEqual(['binary_sensor.warning_berlin']);
    });
  });

  describe('Localization of the rendered card', () => {
    beforeEach(() => {
      hass.states['binary_sensor.nina_warnung_1'] = {
        state: 'on',
        attributes: {
          headline: 'Amtliche WARNUNG vor STURM',
          description: 'Es treten Sturmböen auf.',
          severity: 'Severe',
          start: hoursFromNow(-1),
          expires: hoursFromNow(5),
        },
      };
    });

    it('should localize the map alt text and the info button label', async () => {
      hass.language = 'de';
      hass.entities['sensor.berlin_current_warning_level'] = {
        entity_id: 'sensor.berlin_current_warning_level',
        device_id: 'mock-dwd-device',
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '2',
        attributes: {
          warning_1_headline: 'Amtliche WARNUNG vor FROST',
          warning_1_description: 'Es tritt Frost auf.',
          warning_1_level: 2,
          warning_1_start: hoursFromNow(-1),
          warning_1_end: hoursFromNow(5),
        },
      };

      element.hass = hass;
      element.setConfig({ ...config, dwd_map_land: 'de', dwd_map_position: 'above' });
      await element.updateComplete;

      expect(element.shadowRoot?.querySelector('.map-image-standalone')?.getAttribute('alt')).toBe('DWD-Warnkarte');
      const infoButton = element.shadowRoot?.querySelector<HTMLElement & { label: string }>('.info-button');
      expect(infoButton?.label).toContain('Weitere Informationen zu');
    });

    it('should localize the enlarged map alt text', async () => {
      hass.language = 'de';
      element.hass = hass;
      element.setConfig({
        ...config,
        dwd_map_land: 'de',
        dwd_map_position: 'above',
        show_map_without_warnings: true,
      });
      await element.updateComplete;

      element.shadowRoot?.querySelector<HTMLElement>('.map-container')?.click();
      await element.updateComplete;

      expect(element.shadowRoot?.querySelector('.lightbox img')?.getAttribute('alt')).toBe('Vergrößerte DWD-Warnkarte');
    });
  });

  describe('Update paths', () => {
    const renderSpy = (): ReturnType<typeof vi.spyOn> =>
      vi.spyOn(element as unknown as { render: () => unknown }, 'render');

    const ninaWarning = (headline: string) => ({
      state: 'on',
      attributes: {
        headline,
        description: 'Es treten Sturmböen auf.',
        severity: 'Severe',
        start: hoursFromNow(-1),
        expires: hoursFromNow(5),
      },
    });

    beforeEach(() => {
      hass.states['binary_sensor.nina_warnung_1'] = ninaWarning('Amtliche WARNUNG vor STURM');
    });

    // Home Assistant swaps `hass` on every state change in the instance.
    it('should ignore unrelated hass updates for up to a minute', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        element.hass = hass;
        element.setConfig(config);
        await element.updateComplete;

        const spy = renderSpy();
        const unrelatedUpdate = async (state: string) => {
          element.hass = {
            ...element.hass,
            states: { ...element.hass.states, 'light.kitchen': { state, attributes: {} } },
          } as HomeAssistant;
          await element.updateComplete;
        };
        for (let n = 0; n < 5; n++) await unrelatedUpdate(String(n));
        expect(spy).not.toHaveBeenCalled();

        // "Today" and the map image go stale without a state change.
        vi.setSystemTime(Date.now() + 61_000);
        await unrelatedUpdate('on');
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each<[string, (h: HomeAssistant) => HomeAssistant]>([
      [
        'a slot that did not exist yet',
        (h) => ({ ...h, states: { ...h.states, 'binary_sensor.nina_warnung_7': ninaWarning('Hochwasser') } }),
      ],
      [
        'the map pin zone',
        (h) => ({ ...h, states: { ...h.states, 'zone.home': { attributes: { latitude: 50.5, longitude: 9 } } } }),
      ],
      ['the theme', (h) => ({ ...h, themes: { darkMode: true, themes: {} } })],
      ['the locale', (h) => ({ ...h, locale: { ...h.locale, time_format: '12' } })],
    ])('should re-render for %s', async (_, change) => {
      element.hass = hass;
      element.setConfig({
        ...config,
        dwd_map_land: 'hes',
        dwd_map_position: 'above',
        show_map_without_warnings: true,
        map_pin_zone: 'zone.home',
      });
      await element.updateComplete;

      const spy = renderSpy();
      element.hass = change(hass);
      await element.updateComplete;

      expect(spy).toHaveBeenCalled();
    });

    it('should re-render when a warning entity changes', async () => {
      element.hass = hass;
      element.setConfig(config);
      await element.updateComplete;

      const spy = renderSpy();
      element.hass = {
        ...hass,
        states: {
          ...hass.states,
          'binary_sensor.nina_warnung_1': ninaWarning('Amtliche WARNUNG vor HOCHWASSER'),
        },
      } as HomeAssistant;
      await element.updateComplete;

      expect(spy).toHaveBeenCalled();
      expect(element.shadowRoot?.querySelector('.headline')?.textContent).toContain('HOCHWASSER');
    });

    // The DWD entity ids are resolved through `hass.entities`, which is empty
    // until the entity registry has loaded. The update that fills it differs
    // from its predecessor in nothing else.
    it('should render a dwd_device warning once the entity registry arrives', async () => {
      const registryEntry = {
        'sensor.berlin_current_warning_level': {
          entity_id: 'sensor.berlin_current_warning_level',
          device_id: 'mock-dwd-device',
        },
      };
      hass.states['sensor.berlin_current_warning_level'] = {
        state: '1',
        attributes: {
          warning_1_headline: 'DWD Registry Warning',
          warning_1_level: 2,
          warning_1_start: hoursFromNow(-1),
          warning_1_end: hoursFromNow(5),
        },
      };

      element.hass = hass;
      element.setConfig({ type: 'custom:nina-dwd-card', dwd_device: 'mock-dwd-device' });
      await element.updateComplete;
      expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(0);

      element.hass = { ...hass, entities: registryEntry } as unknown as HomeAssistant;
      await element.updateComplete;

      expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(1);
      expect(element.shadowRoot?.querySelector('.headline')?.textContent).toContain('DWD Registry Warning');
    });

    // An integration reload, a removed area or a rename takes the entity away.
    // The card must notice the entity it was rendering is gone.
    it('should drop a warning whose entity has vanished', async () => {
      element.hass = hass;
      element.setConfig({ type: 'custom:nina-dwd-card', nina_entity_prefix: ['binary_sensor.nina_warnung'] });
      await element.updateComplete;
      expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(1);

      element.hass = { ...hass, states: {} } as unknown as HomeAssistant;
      await element.updateComplete;

      expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(0);
    });

    // Users disable the NINA slot entities they do not need, so slot 2 can be
    // absent while slot 3 holds a live warning.
    it('should render warning slots that follow a gap', async () => {
      hass.states['binary_sensor.nina_warnung_3'] = ninaWarning('Amtliche WARNUNG vor HOCHWASSER');

      element.hass = hass;
      element.setConfig({ type: 'custom:nina-dwd-card', nina_entity_prefix: ['binary_sensor.nina_warnung'] });
      await element.updateComplete;

      const headlines = [...(element.shadowRoot?.querySelectorAll('.headline') ?? [])].map((n) => n.textContent ?? '');
      expect(headlines.length).toBe(2);
      expect(headlines.some((h) => h.includes('STURM'))).toBe(true);
      expect(headlines.some((h) => h.includes('HOCHWASSER'))).toBe(true);
    });
  });

  // The NINA integration deprecated every warning attribute but `id` in 2026.5
  // and removes them in 2026.11. The text is then only available through the
  // `nina.get_details` entity action, which arrived in 2026.8. The card still
  // supports cores from 2026.6, which have the attributes but not the action.
  describe('NINA details via nina.get_details', () => {
    const SLOT = 'binary_sensor.nina_warnung_1';
    const NINA_ONLY: NinaDwdCardConfig = {
      type: 'custom:nina-dwd-card',
      nina_entity_prefix: ['binary_sensor.nina_warnung'],
    };

    /** A slot entity as the integration leaves it from 2026.11 on: `id` and nothing else. */
    const bareSlot = (id: string, lastUpdated = '2026-09-24T10:00:00+00:00') => ({
      state: 'on',
      attributes: { id, friendly_name: 'Warnung 1' },
      last_updated: lastUpdated,
    });

    /** A slot entity as a core before 2026.11 reports it, attributes included. */
    const attributeSlot = (id: string, headline: string) => ({
      state: 'on',
      attributes: {
        id,
        headline,
        description: 'Text aus den Attributen.',
        recommended_actions: 'Empfehlung aus den Attributen.',
        sender: 'Attribut-Absender',
        severity: 'Minor',
        start: hoursFromNow(-1),
        expires: hoursFromNow(5),
      },
      last_updated: '2026-09-24T10:00:00+00:00',
    });

    /** One slot's `nina.get_details` answer, shaped as `binary_sensor.get_details` builds it. */
    const details = (overrides: Record<string, string> = {}) => ({
      headline: 'Amtliche WARNUNG vor STURMBÖEN',
      description: 'Es treten Sturmböen auf.',
      sender: 'Deutscher Wetterdienst',
      severity: 'Severe',
      recommended_actions: 'Fenster schließen.',
      affected_areas: 'Berlin',
      web: '',
      id: 'mow.DE-1',
      sent: hoursFromNow(-2),
      start: hoursFromNow(-1),
      expires: hoursFromNow(5),
      ...overrides,
    });

    /** An entity action's response: one entry per targeted entity. */
    const answer = (byEntity: Record<string, unknown>) => ({ context: { id: 'ctx' }, response: byEntity });

    let callService: ReturnType<typeof vi.fn>;

    const detailCalls = () => callService.mock.calls.filter(([domain]) => domain === 'nina');

    /** Lets the action call resolve and the render it causes land. */
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        await element.updateComplete;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };

    /** Mounts in Home Assistant's order: `setConfig` first, `hass` afterwards. */
    const mount = async (cardConfig: NinaDwdCardConfig = NINA_ONLY) => {
      element.setConfig(cardConfig);
      element.hass = hass;
      await settle();
    };

    const unrelatedUpdate = async (n: number) => {
      element.hass = {
        ...element.hass,
        states: { ...element.hass.states, 'light.kitchen': { state: n % 2 ? 'on' : 'off', attributes: {} } },
      } as HomeAssistant;
      await settle();
    };

    const text = (selector: string) => element.shadowRoot?.querySelector(selector)?.textContent?.trim();

    beforeEach(() => {
      hass.services = { nina: { get_details: {} } };
      callService = vi.fn().mockResolvedValue(answer({ [SLOT]: details() }));
      hass.callService = callService as unknown as HomeAssistant['callService'];
      hass.states[SLOT] = bareSlot('mow.DE-1');
      for (const id of [SLOT, 'binary_sensor.nina_warnung_2']) hass.entities[id] = { platform: 'nina' };
    });

    it('should only ask about entities of the nina platform', async () => {
      hass.states['binary_sensor.nina_warnung_2'] = bareSlot('foreign-2');
      hass.entities['binary_sensor.nina_warnung_2'] = { platform: 'template' };

      await mount();

      expect(detailCalls()).toHaveLength(1);
      expect(detailCalls()[0][3]).toEqual({ entity_id: [SLOT] });
    });

    it('should render a warning from nina.get_details when the attributes are gone', async () => {
      element.setConfig(NINA_ONLY);
      // `setConfig` runs before Home Assistant assigns `hass`.
      expect(callService).not.toHaveBeenCalled();

      element.hass = hass;
      await settle();

      expect(callService).toHaveBeenCalledTimes(1);
      // No error toast: the card has a fallback for a failed call.
      expect(callService).toHaveBeenCalledWith('nina', 'get_details', {}, { entity_id: [SLOT] }, false, true);
      expect(text('.headline')).toBe('Amtliche WARNUNG vor STURMBÖEN');
      expect(text('.description')).toBe('Es treten Sturmböen auf.');
      expect(text('.instruction')).toBe('Fenster schließen.');
      expect(text('.sender')).toBe('Source: Deutscher Wetterdienst');
      expect(element.shadowRoot?.querySelector('.headline')?.getAttribute('style')).toContain('#c62828');
      expect(element.shadowRoot?.querySelector('.bund-link')?.getAttribute('href')).toContain('mow.DE-1');
    });

    it('should prefer the details over the attributes when a core reports both', async () => {
      hass.states[SLOT] = attributeSlot('mow.DE-1', 'Amtliche WARNUNG vor FROST');

      await mount();

      expect(text('.headline')).toBe('Amtliche WARNUNG vor STURMBÖEN');
      expect(text('.description')).toBe('Es treten Sturmböen auf.');
      expect(text('.instruction')).toBe('Fenster schließen.');
    });

    it('should ask once per warning, not on every hass update', async () => {
      await mount();
      for (let n = 0; n < 5; n++) await unrelatedUpdate(n);

      expect(detailCalls()).toHaveLength(1);

      // The slot moves on to another warning. Until its details arrive, the
      // previous warning's text must not be shown under the new one.
      let resolveSecond: (value: unknown) => void = () => undefined;
      callService.mockReturnValueOnce(new Promise((resolve) => (resolveSecond = resolve)));
      element.hass = {
        ...element.hass,
        states: { ...element.hass.states, [SLOT]: bareSlot('mow.DE-2', '2026-09-24T11:00:00+00:00') },
      } as HomeAssistant;
      await settle();

      expect(detailCalls()).toHaveLength(2);
      expect(text('.headline')).not.toContain('STURMBÖEN');

      // An update while that call is in flight must not send a second one.
      await unrelatedUpdate(5);
      expect(detailCalls()).toHaveLength(2);

      resolveSecond(answer({ [SLOT]: details({ headline: 'Amtliche WARNUNG vor HOCHWASSER', id: 'mow.DE-2' }) }));
      await settle();

      expect(text('.headline')).toBe('Amtliche WARNUNG vor HOCHWASSER');
      expect(detailCalls()).toHaveLength(2);
    });

    it('should ask for all slots in one call', async () => {
      hass.states['binary_sensor.nina_warnung_2'] = bareSlot('mow.DE-2');
      callService.mockResolvedValue(
        answer({
          [SLOT]: details(),
          'binary_sensor.nina_warnung_2': details({ headline: 'Amtliche WARNUNG vor HOCHWASSER', id: 'mow.DE-2' }),
        }),
      );

      await mount();

      expect(detailCalls()).toHaveLength(1);
      expect(detailCalls()[0][3]).toEqual({ entity_id: [SLOT, 'binary_sensor.nina_warnung_2'] });
      expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(2);
    });

    it('should read the attributes on a core without the action', async () => {
      hass.services = {};
      hass.states[SLOT] = attributeSlot('mow.DE-1', 'Amtliche WARNUNG vor FROST');

      await mount();

      expect(callService).not.toHaveBeenCalled();
      expect(text('.headline')).toBe('Amtliche WARNUNG vor FROST');
      expect(text('.description')).toBe('Text aus den Attributen.');
      expect(text('.instruction')).toBe('Empfehlung aus den Attributen.');
      expect(text('.sender')).toBe('Source: Attribut-Absender');
    });

    it('should fall back to the attributes and warn once when the call fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      callService.mockRejectedValue(new Error('Unauthorized'));
      hass.states[SLOT] = attributeSlot('mow.DE-1', 'Amtliche WARNUNG vor FROST');

      await mount();
      for (let n = 0; n < 3; n++) await unrelatedUpdate(n);

      expect(text('.headline')).toBe('Amtliche WARNUNG vor FROST');
      expect(text('.instruction')).toBe('Empfehlung aus den Attributen.');
      // Not retried on every update, and logged only once.
      expect(detailCalls()).toHaveLength(1);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it('should still render the warning when the call fails and the attributes are gone', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      callService.mockRejectedValue(new Error('Connection lost'));

      await mount();

      expect(element.shadowRoot?.querySelectorAll('.warning').length).toBe(1);
      expect(text('.headline')).toBe('Warning');
      expect(element.shadowRoot?.querySelector('.bund-link')?.getAttribute('href')).toContain('mow.DE-1');
      warn.mockRestore();
    });

    /**
     * The sensors HA 2026.11 puts next to a slot: one per field, on the slot's
     * device, numbered like the slot. A read-only user may read them.
     */
    const slotSensors = (device: string, slot: number, values: Record<string, string>) => {
      for (const [key, state] of Object.entries(values)) {
        const id = `sensor.nina_${device}_${key}_${slot}`;
        hass.entities[id] = { platform: 'nina', device_id: device, translation_key: key };
        hass.states[id] = { state, attributes: {} } as HomeAssistant['states'][string];
      }
    };

    it('should take headline, sender, severity and time from the slot sensors when the call is refused', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      // What a user in the read-only group gets: the action is refused.
      callService.mockRejectedValue(new Error('Unauthorized'));
      hass.entities[SLOT] = { platform: 'nina', device_id: 'kuenzelsau', translation_key: 'warning' };
      slotSensors('kuenzelsau', 1, {
        headline: 'Kontamination des Trinkwasserspeichers',
        sender: 'Stadt Künzelsau',
        severity: 'severe',
        start: hoursFromNow(-1),
        affected_areas: 'Stadtgebiet Künzelsau',
      });
      // Another slot of the same device, and slot 1 of another device, must not leak in.
      slotSensors('kuenzelsau', 2, { headline: 'Andere Warnung' });
      slotSensors('elsewhere', 1, { headline: 'Fremde Warnung', sender: 'Fremder Absender' });
      hass.states['sensor.nina_kuenzelsau_expires_1'] = {
        state: 'unavailable',
        attributes: {},
      } as HomeAssistant['states'][string];
      hass.entities['sensor.nina_kuenzelsau_expires_1'] = {
        platform: 'nina',
        device_id: 'kuenzelsau',
        translation_key: 'expires',
      };

      await mount();

      expect(text('.headline')).toBe('Kontamination des Trinkwasserspeichers');
      expect(text('.sender')).toContain('Stadt Künzelsau');
      expect(text('.time')?.toLowerCase()).not.toContain('unknown');
      const [warning] = (element as unknown as { _getNinaWarnings(): NinaWarning[] })._getNinaWarnings();
      expect(warning.severity).toBe('Severe');
      expect(warning.expires).toBe('');
      warn.mockRestore();
    });

    it('should prefer nina.get_details over the slot sensors', async () => {
      hass.entities[SLOT] = { platform: 'nina', device_id: 'berlin', translation_key: 'warning' };
      slotSensors('berlin', 1, { headline: 'Kurzfassung aus dem Sensor', severity: 'minor' });

      await mount();

      expect(text('.headline')).toBe('Amtliche WARNUNG vor STURMBÖEN');
      const [warning] = (element as unknown as { _getNinaWarnings(): NinaWarning[] })._getNinaWarnings();
      expect(warning.severity).toBe('Severe');
    });

    it('should retry a failed call after the NINA polling interval', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        callService.mockRejectedValueOnce(new Error('Connection lost'));

        await mount();
        await unrelatedUpdate(0);
        expect(detailCalls()).toHaveLength(1);

        vi.setSystemTime(Date.now() + 6 * 60 * 1000);
        await unrelatedUpdate(1);

        expect(detailCalls()).toHaveLength(2);
        expect(text('.headline')).toBe('Amtliche WARNUNG vor STURMBÖEN');
      } finally {
        vi.useRealTimers();
        warn.mockRestore();
      }
    });

    it('should translate a warning only once its details have arrived', async () => {
      callService.mockImplementation(async (domain: string) =>
        domain === 'nina' ? answer({ [SLOT]: details() }) : { response: { data: '{}' } },
      );

      await mount({ ...NINA_ONLY, enable_translation: true, translation_target: 'English' });

      const translations = callService.mock.calls.filter(([domain]) => domain === 'ai_task');
      expect(translations).toHaveLength(1);
      expect(translations[0][2].instructions).toContain('Es treten Sturmböen auf.');
    });
  });

  // These assertions are enforced by `tsc --noEmit` as much as by vitest: the
  // warning objects below would not compile if `headline` and `description` were
  // declared as required non-nullable strings again, which is the type hole that
  // allowed the missing-headline crash in the first place.
  describe('Warning type contract', () => {
    it('should accept NINA and DWD warnings that carry no headline and no description', () => {
      const nina: NinaWarning = {
        sender: 'Test Sender',
        entity_id: 'binary_sensor.nina_warnung_1',
        severity: 'Minor',
        start: new Date().toISOString(),
        expires: new Date().toISOString(),
      };
      const dwd: DwdWarning = {
        entity_id: 'sensor.berlin_current_warning_level',
        level: 1,
        start: new Date().toISOString(),
        end: new Date().toISOString(),
      };

      expect(nina.headline).toBeUndefined();
      expect(dwd.description).toBeUndefined();
      expect(getWarningHeadline(nina.headline, nina.description, hass)).toBe('Warning');
      expect(getWarningHeadline(dwd.headline, dwd.description, hass)).toBe('Warning');
    });

    it('should accept a null headline and description', () => {
      const warning: NinaWarning = {
        headline: null,
        description: null,
        sender: 'Test Sender',
        entity_id: 'binary_sensor.nina_warnung_1',
        severity: 'Minor',
        start: new Date().toISOString(),
        expires: new Date().toISOString(),
      };

      expect(stripWarningPrefix(warning.headline)).toBe('');
      expect(isHeadlineHidden(warning.headline, ['hitze'])).toBe(false);
    });

    it('should resolve a headline without a hass object', () => {
      expect(getWarningHeadline(undefined, undefined, undefined)).toBe('Warning');
      expect(getWarningHeadline(undefined, '<p>Heavy rain expected.</p>', undefined)).toBe('Heavy rain expected.');
    });
  });
});
