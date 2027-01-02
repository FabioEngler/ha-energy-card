import type { Hass } from './power';

const en = {
  // Card
  power_flow: 'Power flow', default_title: 'Live energy',
  status_live: 'Live', status_updating: 'Updating', status_incomplete: 'Incomplete', status_disconnected: 'Disconnected',
  solar: 'Solar', grid: 'Grid', battery: 'Battery', home: 'Home',
  production: 'Production', importing: 'Importing', exporting: 'Exporting', idle: 'Idle',
  charging: 'Charging', discharging: 'Discharging', calculated: 'Calculated', unavailable: 'Unavailable', soc_missing: 'SoC —',
  estimated: 'estimated', open_details: 'Open entity details',
  diagram_label: 'Power flow between {nodes}',
  sources_title: 'Home power sources', sources_mix: 'Estimated mix', sources_label: 'Estimated household power sources',
  sources_hint: 'Sources allocated proportionally after export and battery charging.',
  updating_waiting: 'Waiting for source readings to balance.',
  updating_held: 'Showing the last balanced home total and source mix while readings catch up.',
  consumers: 'Consumers', device_one: '{count} device', device_other: '{count} devices', other: 'Other consumption',
  offline: 'Offline', offline_hint: 'No usable power reading. Counted as 0 W.',
  warning_mismatch: 'Measurements do not balance. Check sensor directions, overlapping consumers, and update timing.',
  warning_unavailable: 'Some source sensors are unavailable or do not report a power unit such as W or kW. Totals that depend on them are unavailable.',
  battery_full_in: 'Full in {time}', battery_empty_in: 'Empty in {time}', battery_reserve_in: 'At reserve in {time}',
  today: 'Today', today_label: 'Energy today', today_hint: 'Since midnight',
  today_solar: 'Produced', today_home: 'Consumed', today_grid_import: 'Imported', today_grid_export: 'Exported', today_battery_charge: 'Charged', today_battery_discharge: 'Discharged',
  self_sufficiency: 'Self-sufficiency', self_consumption: 'Self-consumption',
  today_missing: 'Consumption needs these additional energy sensors: {fields}.',
  today_no_statistics: 'No statistics recorded for {sensors}.',
  empty: 'Select your solar, grid, and battery sensors in the visual editor to get started.',
  // Editor
  ed_detect: 'Detect sensors', ed_detecting: 'Searching…',
  ed_detect_hint: 'Fills empty fields from your energy dashboard, or from clearly named sensors. Existing choices are kept.',
  ed_detect_done: 'Added: {fields}. Please check the sensors and their directions.',
  ed_detect_none: 'No additional sensors found.',
  ed_detect_ambiguous: 'Several sources found for {fields}. Choose one sensor, or combine them with a Home Assistant sum helper.',
  ed_title: 'Title', ed_solar: 'Solar production', ed_soc: 'Battery state of charge',
  ed_soc_low: 'Low battery below (%)', ed_soc_high: 'High battery from (%)',
  ed_animation: 'Flow animation', ed_animation_auto: 'Follow device preference', ed_animation_on: 'Always animate', ed_animation_off: 'Off',
  ed_animation_max: 'Full animation at (W)', ed_sort: 'Sort consumers by current power',
  ed_layout: 'Layout', ed_layout_normal: 'Normal', ed_layout_compact: 'Compact',
  ed_show_header: 'Show title', ed_show_sources: 'Show home power sources', ed_show_consumers: 'Show consumers',
  solar_plants: 'Solar plants', solar_plants_energy: 'kWh since midnight', solar_load: '{percent} of peak power',
  ed_plants_hint: 'For several plants, such as a roof system and balcony plants. Add every plant: their sum replaces the single solar sensor above, which then only opens when you tap Solar. A plant that stops reporting at night or in twilight counts as 0 W.',
  ed_plant_energy: 'Energy meter (kWh, optional)', ed_plant_peak: 'Peak power (kWp, optional)', ed_add_plant: 'Add a solar plant', ed_show_solar: 'Show solar plants',
  separate_meter: 'Separate meter', separate_meter_hint: 'Not part of the home', main_meter: 'House meter',
  ed_separate_hint: 'For a device with its own electricity meter that your grid sensor does not see, such as a heat pump on its own tariff. It is shown below the grid and never counted as home consumption. If your grid sensor already includes the device, add it under Consumers instead.',
  ed_show_separate: 'Show separate meter',
  ed_show_energy: 'Show energy today', ed_show_top_consumers: 'Show top consumers in the diagram',
  ed_capacity: 'Usable battery capacity (kWh)', ed_reserve: 'Battery reserve (%)',
  ed_capacity_hint: 'With capacity and state of charge, the card estimates the time until the battery is full or down to its reserve.',
  ed_error_capacity: 'Enter a value above 0 kWh. Not saved yet.', ed_error_reserve: 'Enter a value from 0 to 99. Not saved yet.',
  ed_energy: 'Energy today (kWh)', ed_energy_hint: 'Choose the meters of your energy dashboard. Several meters per field are added up, for example two tariffs. Total and daily meters both work, as long as Home Assistant records statistics for them.',
  ed_energy_solar: 'Solar energy', ed_energy_grid_import: 'Imported energy', ed_energy_grid_export: 'Exported energy', ed_energy_battery_charge: 'Battery charged', ed_energy_battery_discharge: 'Battery discharged',
  ed_soc_hint: 'The battery icon and the ring around it follow state of charge: red below the low threshold, amber in between, green from the high threshold. Charging/discharging glow is independent.',
  ed_animation_hint: 'Follow device preference respects reduced motion. Always animate enables moving flow dots even when reduced motion is enabled on this device. Full animation at sets the power where speed, particle density, brightness, and line thickness reach their limits. Higher readings still display normally.',
  ed_error_soc: 'Low must be smaller than high, both between 0 and 100. Not saved yet.',
  ed_error_animation_max: 'Enter a value above 0 W. Not saved yet.',
  ed_colors: 'Colors', ed_colors_hint: 'Enter #RGB or #RRGGBB. Clear a hex field to restore its default.', ed_color_invalid: 'Use #RGB or #RRGGBB',
  ed_color_picker: '{name} picker', ed_color_hex: '{name} hex',
  ed_battery_low: 'Battery low', ed_battery_medium: 'Battery medium', ed_battery_high: 'Battery high',
  ed_battery_direction: 'Discharge supplies the home; charge draws power from it.', ed_grid_direction: 'Import supplies the home; export sends power to the grid.',
  ed_signed: 'One signed sensor', ed_signed_sensor: 'Signed power sensor', ed_invert: 'Invert direction (default: positive = import / discharge)',
  ed_discharge: 'Discharge power', ed_charge: 'Charge power', ed_import: 'Grid import', ed_export: 'Grid export',
  ed_consumers_hint: 'Choose individual, non-overlapping power sensors. Home consumption is calculated automatically.',
  ed_consumer_sensor: 'Power sensor', ed_consumer_name: 'Display name', ed_consumer_icon: 'Icon', ed_consumer_color: 'Color (optional)',
  ed_move_up: 'Move up', ed_remove: 'Remove', ed_add_consumer: 'Add a consumer',
  ed_units_hint: 'Sensors must report power (mW, W, kW, or MW), not energy (kWh). A combined sensor uses positive values for grid import or battery discharge; use invert direction if necessary. Sources left empty count as zero and are hidden.',
};
export type TextKey = keyof typeof en;

const de: Record<TextKey, string> = {
  power_flow: 'Energiefluss', default_title: 'Energie live',
  status_live: 'Live', status_updating: 'Abgleich', status_incomplete: 'Unvollständig', status_disconnected: 'Getrennt',
  solar: 'Solar', grid: 'Netz', battery: 'Batterie', home: 'Haus',
  production: 'Erzeugung', importing: 'Bezug', exporting: 'Einspeisung', idle: 'Inaktiv',
  charging: 'Lädt', discharging: 'Entlädt', calculated: 'Berechnet', unavailable: 'Keine Daten', soc_missing: 'Stand —',
  estimated: 'geschätzt', open_details: 'Details der Entität öffnen',
  diagram_label: 'Energiefluss zwischen {nodes}',
  sources_title: 'Stromquellen im Haus', sources_mix: 'Geschätzter Mix', sources_label: 'Geschätzte Stromquellen des Haushalts',
  sources_hint: 'Anteile nach Abzug von Einspeisung und Batterieladung proportional verteilt.',
  updating_waiting: 'Warte, bis die Messwerte zusammenpassen.',
  updating_held: 'Letzter ausgeglichener Hausverbrauch und Mix, bis alle Messwerte aktualisiert sind.',
  consumers: 'Verbraucher', device_one: '{count} Gerät', device_other: '{count} Geräte', other: 'Sonstiger Verbrauch',
  offline: 'Offline', offline_hint: 'Kein brauchbarer Leistungswert. Zählt als 0 W.',
  warning_mismatch: 'Die Messwerte passen nicht zusammen. Prüfe Richtung der Sensoren, doppelt gezählte Verbraucher und Aktualisierungszeiten.',
  warning_unavailable: 'Einige Quellensensoren sind nicht verfügbar oder liefern keine Leistung in einer Einheit wie W oder kW. Davon abhängige Summen fehlen.',
  battery_full_in: 'Voll in {time}', battery_empty_in: 'Leer in {time}', battery_reserve_in: 'Reserve in {time}',
  today: 'Heute', today_label: 'Energie heute', today_hint: 'Seit Mitternacht',
  today_solar: 'Erzeugt', today_home: 'Verbraucht', today_grid_import: 'Bezogen', today_grid_export: 'Eingespeist', today_battery_charge: 'Geladen', today_battery_discharge: 'Entladen',
  self_sufficiency: 'Autarkie', self_consumption: 'Eigenverbrauch',
  today_missing: 'Für den Verbrauch fehlen noch Energiesensoren: {fields}.',
  today_no_statistics: 'Keine Statistik vorhanden für {sensors}.',
  empty: 'Wähle im visuellen Editor deine Sensoren für Solar, Netz und Batterie aus.',
  ed_detect: 'Sensoren erkennen', ed_detecting: 'Suche läuft…',
  ed_detect_hint: 'Füllt leere Felder aus deinem Energie-Dashboard oder anhand eindeutig benannter Sensoren. Vorhandene Einstellungen bleiben erhalten.',
  ed_detect_done: 'Ergänzt: {fields}. Bitte prüfe die Sensoren und ihre Richtung.',
  ed_detect_none: 'Keine weiteren Sensoren gefunden.',
  ed_detect_ambiguous: 'Mehrere Quellen gefunden für {fields}. Wähle einen Sensor aus oder fasse sie mit einem Summen-Helfer in Home Assistant zusammen.',
  ed_title: 'Titel', ed_solar: 'Solarerzeugung', ed_soc: 'Ladestand der Batterie',
  ed_soc_low: 'Batterie niedrig unter (%)', ed_soc_high: 'Batterie hoch ab (%)',
  ed_animation: 'Animation', ed_animation_auto: 'Geräteeinstellung folgen', ed_animation_on: 'Immer animieren', ed_animation_off: 'Aus',
  ed_animation_max: 'Volle Animation ab (W)', ed_sort: 'Verbraucher nach aktueller Leistung sortieren',
  ed_layout: 'Darstellung', ed_layout_normal: 'Normal', ed_layout_compact: 'Kompakt',
  ed_show_header: 'Titel anzeigen', ed_show_sources: 'Stromquellen anzeigen', ed_show_consumers: 'Verbraucher anzeigen',
  solar_plants: 'Solaranlagen', solar_plants_energy: 'kWh seit Mitternacht', solar_load: '{percent} der Nennleistung',
  ed_plants_hint: 'Für mehrere Anlagen, zum Beispiel Dachanlage und Balkonkraftwerke. Füge jede Anlage hinzu: Ihre Summe ersetzt den einzelnen Solarsensor oben. Dieser öffnet sich dann nur noch beim Antippen von Solar. Meldet sich eine Anlage nachts oder in der Dämmerung ab, zählt sie als 0 W.',
  ed_plant_energy: 'Energiezähler (kWh, optional)', ed_plant_peak: 'Nennleistung (kWp, optional)', ed_add_plant: 'Solaranlage hinzufügen', ed_show_solar: 'Solaranlagen anzeigen',
  separate_meter: 'Zweiter Stromzähler', separate_meter_hint: 'Nicht im Hausverbrauch', main_meter: 'Hauszähler',
  ed_separate_hint: 'Für ein Gerät mit eigenem Stromzähler, das dein Netz-Sensor nicht mitmisst, zum Beispiel eine Wärmepumpe mit eigenem Tarif. Es erscheint unter dem Netz und zählt nie zum Hausverbrauch. Ist es im Netz-Sensor schon enthalten, füge es stattdessen bei den Verbrauchern hinzu.',
  ed_show_separate: 'Zweiten Stromzähler anzeigen',
  ed_show_energy: 'Energie heute anzeigen', ed_show_top_consumers: 'Top-Verbraucher im Diagramm anzeigen',
  ed_capacity: 'Nutzbare Batteriekapazität (kWh)', ed_reserve: 'Batteriereserve (%)',
  ed_capacity_hint: 'Mit Kapazität und Ladestand schätzt die Karte, wann die Batterie voll oder bis auf die Reserve entladen ist.',
  ed_error_capacity: 'Gib einen Wert über 0 kWh ein. Noch nicht gespeichert.', ed_error_reserve: 'Gib einen Wert von 0 bis 99 ein. Noch nicht gespeichert.',
  ed_energy: 'Energie heute (kWh)', ed_energy_hint: 'Wähle die Zähler aus deinem Energie-Dashboard. Mehrere Zähler pro Feld werden addiert, zum Beispiel zwei Tarife. Gesamt- und Tageszähler funktionieren beide, solange Home Assistant Statistiken dafür aufzeichnet.',
  ed_energy_solar: 'Solarenergie', ed_energy_grid_import: 'Bezogene Energie', ed_energy_grid_export: 'Eingespeiste Energie', ed_energy_battery_charge: 'Batterie geladen', ed_energy_battery_discharge: 'Batterie entladen',
  ed_soc_hint: 'Batteriesymbol und Ring zeigen den Ladestand: rot unter dem niedrigen Schwellwert, dazwischen gelb, grün ab dem hohen Schwellwert. Das Leuchten beim Laden und Entladen ist davon unabhängig.',
  ed_animation_hint: '„Geräteeinstellung folgen“ berücksichtigt reduzierte Bewegung. „Immer animieren“ zeigt bewegte Punkte auch dann, wenn auf dem Gerät reduzierte Bewegung aktiv ist. „Volle Animation ab“ legt fest, ab welcher Leistung Tempo, Dichte, Helligkeit und Linienstärke ihr Maximum erreichen. Höhere Werte werden normal angezeigt.',
  ed_error_soc: 'Niedrig muss kleiner sein als hoch, beide zwischen 0 und 100. Noch nicht gespeichert.',
  ed_error_animation_max: 'Gib einen Wert über 0 W ein. Noch nicht gespeichert.',
  ed_colors: 'Farben', ed_colors_hint: 'Gib #RGB oder #RRGGBB ein. Ein leeres Feld stellt den Standard wieder her.', ed_color_invalid: 'Bitte #RGB oder #RRGGBB verwenden',
  ed_color_picker: '{name} Auswahl', ed_color_hex: '{name} Hexwert',
  ed_battery_low: 'Batterie niedrig', ed_battery_medium: 'Batterie mittel', ed_battery_high: 'Batterie hoch',
  ed_battery_direction: 'Entladen versorgt das Haus, Laden entnimmt Leistung.', ed_grid_direction: 'Bezug versorgt das Haus, Einspeisung geht ins Netz.',
  ed_signed: 'Ein Sensor mit Vorzeichen', ed_signed_sensor: 'Leistungssensor mit Vorzeichen', ed_invert: 'Richtung umkehren (Standard: positiv = Bezug / Entladen)',
  ed_discharge: 'Entladeleistung', ed_charge: 'Ladeleistung', ed_import: 'Netzbezug', ed_export: 'Einspeisung',
  ed_consumers_hint: 'Wähle einzelne Leistungssensoren, die sich nicht überschneiden. Der Hausverbrauch wird automatisch berechnet.',
  ed_consumer_sensor: 'Leistungssensor', ed_consumer_name: 'Anzeigename', ed_consumer_icon: 'Symbol', ed_consumer_color: 'Farbe (optional)',
  ed_move_up: 'Nach oben', ed_remove: 'Entfernen', ed_add_consumer: 'Verbraucher hinzufügen',
  ed_units_hint: 'Sensoren müssen Leistung liefern (mW, W, kW oder MW), keine Energie (kWh). Ein Sensor mit Vorzeichen ist bei Netzbezug und Entladen positiv, sonst die Richtung umkehren. Leere Quellen zählen als null und werden ausgeblendet.',
};

const translations: Record<string, Record<TextKey, string>> = { en, de };
// Mirrors Home Assistant's own number format setting from the user profile.
const NUMBER_LOCALES: Record<string, string[] | undefined> = {
  comma_decimal: ['en-US', 'en'], decimal_comma: ['de', 'es', 'it'], space_comma: ['fr', 'sv', 'cs'], quote_decimal: ['de-CH'],
};
const SPACE_BEFORE_PERCENT = new Set(['cs', 'de', 'fi', 'fr', 'sk', 'sv']);

export interface Localizer {
  text(key: TextKey, values?: Record<string, string | number>): string;
  /** Text with a singular and a plural form, such as `device`. */
  count(key: 'device', count: number): string;
  number(value: number, digits?: number): string;
  percent(value: number | string): string;
}

function create(language: string, numberFormat: string): Localizer {
  const base = language.split(/[-_]/)[0].toLowerCase();
  const strings = translations[base] ?? en;
  const locales = numberFormat === 'system' ? undefined : numberFormat === 'none' ? 'en-US' : NUMBER_LOCALES[numberFormat] ?? language;
  const formats = new Map<number, Intl.NumberFormat>();
  const text: Localizer['text'] = (key, values = {}) => strings[key].replace(/\{(\w+)\}/g, (match, name) => name in values ? String(values[name]) : match);
  const number: Localizer['number'] = (value, digits = 0) => {
    let format = formats.get(digits);
    if (!format) {
      const options = { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: numberFormat !== 'none' };
      try { format = new Intl.NumberFormat(locales, options); } catch { format = new Intl.NumberFormat('en', options); }
      formats.set(digits, format);
    }
    // Avoid "-0" for tiny negative readings.
    return format.format(Math.abs(value) < .5 / 10 ** digits ? 0 : value);
  };
  return {
    text, number,
    count: (key, count) => text(count === 1 ? `${key}_one` : `${key}_other`, { count: number(count) }),
    percent: value => `${typeof value === 'number' ? number(value) : value}${SPACE_BEFORE_PERCENT.has(base) ? '\u00a0' : ''}%`,
  };
}

const cache = new Map<string, Localizer>();
/** Follows the language and number format of the Home Assistant user. */
export function localizer(hass?: Hass): Localizer {
  const language = hass?.locale?.language || hass?.language || 'en';
  const numberFormat = hass?.locale?.number_format || 'language';
  const key = `${language}|${numberFormat}`;
  let result = cache.get(key);
  if (!result) cache.set(key, result = create(language, numberFormat));
  return result;
}
