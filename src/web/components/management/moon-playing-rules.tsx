import type { LeagueRules } from '#models/league/league';
import { managementCopy as copy } from '#copy/en/management';
import { FieldTooltip, TooltipScope } from '#components/ui/menu-controls';
import { Info } from 'lucide-react';

export function MoonPlayingRules({
  rules,
  onChange,
}: {
  rules: LeagueRules;
  onChange: (rules: LeagueRules) => void;
}) {
  const mercyRule = rules.mercyRule;
  function updateMercy(enabled: boolean) {
    onChange({
      ...rules,
      mercyRule: enabled
        ? (mercyRule ?? {
            runsAhead: 10,
            afterInning: Math.min(7, rules.regulationInnings),
            postseason: false,
          })
        : undefined,
    });
  }
  return (
    <fieldset className="management-fields management-wide">
      <legend>{copy.moonPlayingRules}</legend>
      <TooltipScope>
        <label>
          {copy.regulationInnings}
          <select
            value={rules.regulationInnings}
            onChange={(event) => {
              const regulationInnings = Number(event.target.value);
              onChange({
                ...rules,
                regulationInnings,
                mercyRule: mercyRule
                  ? {
                      ...mercyRule,
                      afterInning: Math.min(mercyRule.afterInning, regulationInnings),
                    }
                  : undefined,
              });
            }}
          >
            <option value={7}>{copy.sevenInnings}</option>
            <option value={9}>{copy.nineInnings}</option>
          </select>
        </label>
        <label>
          <span>
            <input
              type="checkbox"
              checked={Boolean(mercyRule)}
              onChange={(event) => updateMercy(event.target.checked)}
            />{' '}
            {copy.mercyRuleEnabled}
          </span>
        </label>
        <div className="management-field-with-help">
          <label>
            <span>
              <input
                type="checkbox"
                checked={Boolean(rules.generalDesignatedHitter)}
                disabled={!rules.designatedHitter || Boolean(rules.continuousBattingOrder)}
                onChange={(event) =>
                  onChange({ ...rules, generalDesignatedHitter: event.target.checked })
                }
              />{' '}
              {copy.generalDesignatedHitter}
            </span>
          </label>
          <RuleHelp label={copy.generalDesignatedHitter} text={copy.generalDesignatedHitterHelp} />
        </div>
        <div className="management-field-with-help">
          <label>
            <span>
              <input
                type="checkbox"
                checked={Boolean(rules.continuousBattingOrder)}
                disabled={rules.designatedHitter}
                onChange={(event) =>
                  onChange({
                    ...rules,
                    continuousBattingOrder: event.target.checked,
                    generalDesignatedHitter: event.target.checked
                      ? false
                      : rules.generalDesignatedHitter,
                  })
                }
              />{' '}
              {copy.continuousBattingOrder}
            </span>
          </label>
          <RuleHelp label={copy.continuousBattingOrder} text={copy.continuousBattingOrderHelp} />
        </div>
        {mercyRule && (
          <>
            <label>
              {copy.mercyRunMargin}
              <input
                type="number"
                min={1}
                max={30}
                value={mercyRule.runsAhead}
                onChange={(event) =>
                  onChange({
                    ...rules,
                    mercyRule: { ...mercyRule, runsAhead: event.target.valueAsNumber || 1 },
                  })
                }
              />
            </label>
            <label>
              {copy.mercyAfterInning}
              <select
                value={mercyRule.afterInning}
                onChange={(event) =>
                  onChange({
                    ...rules,
                    mercyRule: { ...mercyRule, afterInning: Number(event.target.value) },
                  })
                }
              >
                {Array.from({ length: rules.regulationInnings }, (_, index) => index + 1).map(
                  (inning) => (
                    <option value={inning} key={inning}>
                      {inning}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label>
              <span>
                <input
                  type="checkbox"
                  checked={mercyRule.postseason}
                  onChange={(event) =>
                    onChange({
                      ...rules,
                      mercyRule: { ...mercyRule, postseason: event.target.checked },
                    })
                  }
                />{' '}
                {copy.postseasonMercy}
              </span>
            </label>
          </>
        )}
      </TooltipScope>
    </fieldset>
  );
}

function RuleHelp({ label, text }: { label: string; text: string }) {
  return (
    <FieldTooltip label={label} text={text}>
      <button type="button" className="management-field-help" aria-label={copy.settingHelp(label)}>
        <Info size={16} aria-hidden="true" />
      </button>
    </FieldTooltip>
  );
}
