import type { FieldError } from '@/lib/api/client';
import type {
  AdminCatalogIngredient,
  AdminCatalogRef,
  CatalogTab,
} from '@/lib/admin/catalog';
import { slugifyCatalogId } from '@/lib/admin/catalog';
import { formatMessage, getAdminMessages } from '@/lib/i18n';

export type CatalogFormValues = {
  id: string;
  nameVi: string;
  nameEn: string;
  aliases: string[];
  aliasDraft: string;
  defaultAvailable: boolean;
};

export type CatalogFormState = {
  open: boolean;
  mode: 'create' | 'edit';
  tab: CatalogTab;
  targetId: string | null;
  baseVersion: number | null;
  idManuallyEdited: boolean;
  values: CatalogFormValues;
  baseline: CatalogFormValues;
};

export type PersistedCatalogDraft = {
  mode: 'create' | 'edit';
  tab: CatalogTab;
  targetId: string | null;
  baseVersion: number | null;
  values: CatalogFormValues;
};

export type CatalogFormFieldErrors = {
  id?: string;
  nameVi?: string;
  nameEn?: string;
  aliases?: string;
};

const SLUG_REGEX = /^[a-z0-9-]{1,64}$/;

export function emptyFormValues(): CatalogFormValues {
  return {
    id: '',
    nameVi: '',
    nameEn: '',
    aliases: [],
    aliasDraft: '',
    defaultAvailable: false,
  };
}

export function createClosedFormState(tab: CatalogTab): CatalogFormState {
  const empty = emptyFormValues();
  return {
    open: false,
    mode: 'create',
    tab,
    targetId: null,
    baseVersion: null,
    idManuallyEdited: false,
    values: empty,
    baseline: empty,
  };
}

export function createNewItemFormState(tab: CatalogTab): CatalogFormState {
  const empty = emptyFormValues();
  return {
    open: true,
    mode: 'create',
    tab,
    targetId: null,
    baseVersion: null,
    idManuallyEdited: false,
    values: empty,
    baseline: empty,
  };
}

export function createEditItemFormState(
  tab: CatalogTab,
  item: AdminCatalogIngredient | AdminCatalogRef,
): CatalogFormState {
  const isIngredient = tab === 'ingredients' && 'aliases' in item;
  const baseline: CatalogFormValues = {
    id: item.id,
    nameVi: item.name.vi,
    nameEn: item.name.en,
    aliases: isIngredient ? [...item.aliases] : [],
    aliasDraft: '',
    defaultAvailable: isIngredient ? item.defaultAvailable : false,
  };
  return {
    open: true,
    mode: 'edit',
    tab,
    targetId: item.id,
    baseVersion: item.version,
    idManuallyEdited: true,
    values: { ...baseline, aliases: [...baseline.aliases] },
    baseline,
  };
}

export function isCatalogFormDirty(state: CatalogFormState): boolean {
  if (!state.open) return false;
  const a = state.values;
  const b = state.baseline;
  if (
    a.id !== b.id ||
    a.nameVi !== b.nameVi ||
    a.nameEn !== b.nameEn ||
    a.aliasDraft.trim() !== b.aliasDraft.trim() ||
    a.defaultAvailable !== b.defaultAvailable
  ) {
    return true;
  }
  if (a.aliases.length !== b.aliases.length) return true;
  return a.aliases.some((val, idx) => val !== b.aliases[idx]);
}

export function updateFormNameField(
  state: CatalogFormState,
  field: 'nameVi' | 'nameEn',
  nextValue: string,
): CatalogFormState {
  const nextValues = { ...state.values, [field]: nextValue };
  if (state.mode === 'create' && !state.idManuallyEdited) {
    const slugSource = nextValues.nameEn.trim() ? nextValues.nameEn : nextValues.nameVi;
    nextValues.id = slugifyCatalogId(slugSource);
  }
  return { ...state, values: nextValues };
}

export function normalizeAliasTag(raw: string): string {
  return raw.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

export function addAliasTag(
  aliases: readonly string[],
  rawInput: string,
): { nextAliases: string[]; error?: string } {
  const cf = getAdminMessages().catalog.form;
  const cleaned = normalizeAliasTag(rawInput);
  if (!cleaned) {
    return { nextAliases: [...aliases], error: cf.aliasRequired };
  }
  if ([...cleaned].length > 150) {
    return { nextAliases: [...aliases], error: cf.aliasTooLong };
  }
  const needle = cleaned.toLowerCase();
  if (aliases.some((a) => normalizeAliasTag(a).toLowerCase() === needle)) {
    return { nextAliases: [...aliases], error: formatMessage(cf.aliasDuplicate, { alias: cleaned }) };
  }
  return { nextAliases: [...aliases, cleaned] };
}

export function commitPendingAliasDraft(values: CatalogFormValues): {
  aliases: string[];
  aliasDraftError?: string;
} {
  if (!values.aliasDraft.trim()) {
    return { aliases: [...values.aliases] };
  }
  const res = addAliasTag(values.aliases, values.aliasDraft);
  if (res.error && !res.error.includes('đã có')) {
    return { aliases: res.nextAliases, aliasDraftError: res.error };
  }
  return { aliases: res.nextAliases };
}

export function validateCatalogFormClient(state: CatalogFormState): CatalogFormFieldErrors {
  const cf = getAdminMessages().catalog.form;
  const errors: CatalogFormFieldErrors = {};
  const maxNameLen = state.tab === 'ingredients' ? 150 : 100;
  const trimmedId = state.values.id.trim();
  if (state.mode === 'create') {
    if (!trimmedId) {
      errors.id = cf.idRequired;
    } else if (!SLUG_REGEX.test(trimmedId)) {
      errors.id = cf.idInvalid;
    }
  }
  if (!state.values.nameVi.trim()) {
    errors.nameVi = cf.nameViRequired;
  } else if ([...state.values.nameVi].length > maxNameLen) {
    errors.nameVi = formatMessage(cf.nameViTooLong, { max: maxNameLen });
  }
  if (!state.values.nameEn.trim()) {
    errors.nameEn = cf.nameEnRequired;
  } else if ([...state.values.nameEn].length > maxNameLen) {
    errors.nameEn = formatMessage(cf.nameEnTooLong, { max: maxNameLen });
  }
  if (state.tab === 'ingredients' && state.values.aliasDraft.trim()) {
    const check = addAliasTag(state.values.aliases, state.values.aliasDraft);
    if (check.error && !check.error.includes('đã có')) {
      errors.aliases = check.error;
    }
  }
  return errors;
}

export function mapServerCatalogFieldErrors(
  errors: readonly FieldError[],
): CatalogFormFieldErrors {
  const mapped: CatalogFormFieldErrors = {};
  for (const err of errors) {
    if (err.field === 'id' && !mapped.id) {
      mapped.id = err.message;
    } else if (err.field === 'name.vi' && !mapped.nameVi) {
      mapped.nameVi = err.message;
    } else if (err.field === 'name.en' && !mapped.nameEn) {
      mapped.nameEn = err.message;
    } else if ((err.field === 'aliases' || err.field.startsWith('aliases[')) && !mapped.aliases) {
      mapped.aliases = err.message;
    }
  }
  return mapped;
}

export function buildCatalogDraftKey(
  tab: CatalogTab,
  mode: 'create' | 'edit',
  targetId: string | null,
): string {
  return `catalog:${tab}:${mode}:${mode === 'edit' && targetId ? targetId : 'new'}`;
}

export function isValidPersistedCatalogDraft(data: unknown): data is PersistedCatalogDraft {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const d = data as Partial<PersistedCatalogDraft>;
  if (d.mode !== 'create' && d.mode !== 'edit') return false;
  if (d.tab !== 'ingredients' && d.tab !== 'units' && d.tab !== 'cuisines') return false;
  if (
    d.baseVersion !== null &&
    (typeof d.baseVersion !== 'number' || !Number.isInteger(d.baseVersion) || d.baseVersion < 0)
  ) {
    return false;
  }
  if (!d.values || typeof d.values !== 'object') return false;
  return (
    typeof d.values.id === 'string' &&
    typeof d.values.nameVi === 'string' &&
    typeof d.values.nameEn === 'string' &&
    Array.isArray(d.values.aliases) &&
    d.values.aliases.every((a) => typeof a === 'string') &&
    typeof d.values.aliasDraft === 'string' &&
    typeof d.values.defaultAvailable === 'boolean'
  );
}

export type RestoredCatalogFormResult = {
  formState: CatalogFormState;
  restoredFromDraft: boolean;
  staleVersionConflict: boolean;
  conflictMessage: string | null;
};

/**
 * Khôi phục bản nháp lưu tạm nhưng giữ nguyên baseVersion gốc của bản nháp (QA-02);
 * nếu phiên bản trên máy chủ đã thay đổi thì đánh dấu xung đột rõ ràng thay vì tự rebase ngầm.
 */
export function restoreCatalogFormWithDraft(
  baseState: CatalogFormState,
  persisted: unknown,
): RestoredCatalogFormResult {
  if (
    !isValidPersistedCatalogDraft(persisted) ||
    persisted.mode !== baseState.mode ||
    persisted.tab !== baseState.tab ||
    persisted.targetId !== baseState.targetId
  ) {
    return {
      formState: baseState,
      restoredFromDraft: false,
      staleVersionConflict: false,
      conflictMessage: null,
    };
  }

  const retainedVersion =
    baseState.mode === 'edit' ? (persisted.baseVersion ?? baseState.baseVersion) : null;
  const staleVersionConflict =
    baseState.mode === 'edit' &&
    persisted.baseVersion !== null &&
    baseState.baseVersion !== null &&
    persisted.baseVersion !== baseState.baseVersion;

  return {
    formState: {
      ...baseState,
      baseVersion: retainedVersion,
      values: {
        ...persisted.values,
        aliases: [...persisted.values.aliases],
      },
      idManuallyEdited: true,
    },
    restoredFromDraft: true,
    staleVersionConflict,
    conflictMessage: staleVersionConflict
      ? formatMessage(getAdminMessages().catalog.form.draftVersionConflict, {
          draftVersion: String(persisted.baseVersion),
          serverVersion: String(baseState.baseVersion),
        })
      : null,
  };
}
