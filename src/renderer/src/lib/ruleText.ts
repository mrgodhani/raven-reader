// A rule in words: its sentence in Settings, the editor's choices and the hidden list's heading.
import type { MessageKey, Translate } from '@shared/i18n/translate'
import type { Rule, RuleAction, RuleField, RuleTest } from '@shared/rules'

type JoinList = (items: readonly string[], type?: 'conjunction' | 'disjunction') => string

export const DESCRIBE_KEYS: Record<RuleAction, MessageKey> = {
  hide: 'settings.rules.describe.hide',
  read: 'settings.rules.describe.read',
  favourite: 'settings.rules.describe.favourite'
}

const CONDITION_KEYS: Record<RuleField, Record<RuleTest, MessageKey>> = {
  title: {
    word: 'settings.rules.condition.title.word',
    contains: 'settings.rules.condition.title.contains',
    'not-word': 'settings.rules.condition.title.not-word'
  },
  text: {
    word: 'settings.rules.condition.text.word',
    contains: 'settings.rules.condition.text.contains',
    'not-word': 'settings.rules.condition.text.not-word'
  },
  author: {
    word: 'settings.rules.condition.author.word',
    contains: 'settings.rules.condition.author.contains',
    'not-word': 'settings.rules.condition.author.not-word'
  }
}

/** The rest are counted, so twenty conditions don't fill the page. */
const SHOWN_CONDITIONS = 3

/** The conditions as one clause: “the title has “sponsored” or the author has “Ann””. */
export function conditionsText(
  rule: Pick<Rule, 'conditions' | 'match'>,
  t: Translate,
  join: JoinList
): string {
  const shown = rule.conditions
    .slice(0, SHOWN_CONDITIONS)
    .map(({ field, test, value }) => t(CONDITION_KEYS[field][test], { value }))
  const count = rule.conditions.length - shown.length
  if (count > 0) shown.push(t('settings.rules.moreConditions', { count }))
  return join(shown, rule.match === 'all' ? 'conjunction' : 'disjunction')
}

/** The rule's own name, or its conditions. */
export const ruleLabel = (rule: Rule, t: Translate, join: JoinList): string =>
  rule.name || conditionsText(rule, t, join)
