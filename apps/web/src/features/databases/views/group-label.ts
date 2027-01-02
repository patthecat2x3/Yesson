import type { Translate } from '../../../lib/i18n/types';
import type { ClientGroupBucket } from '../types';

/** Display text for a group header. Option names are user content and stay as written. */
export function groupLabel(
  bucket: Pick<ClientGroupBucket, 'key' | 'label' | 'value'>,
  t: Translate,
): string {
  if (bucket.key === '__all__') return t('common.all');
  if (bucket.key === '__empty__') {
    return t('databases.group.noName', { name: bucket.label.replace(/^No /, '') });
  }
  if (typeof bucket.value === 'boolean') {
    return bucket.value ? t('databases.checked') : t('databases.unchecked');
  }
  return bucket.label;
}
