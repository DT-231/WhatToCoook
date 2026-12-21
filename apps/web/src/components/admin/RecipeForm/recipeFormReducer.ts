import type { FieldError } from '@/lib/api/client';
import {
  formatAdminDateTime,
  type AdminRecipeDetail,
  type AdminRecipeRequest,
  type AdminRecipeStatus,
} from '@/lib/admin/recipes';
import { formatMessage, getAdminMessages } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { pickLocalizedName, sortByPosition } from '@/lib/recipe/detail';

export type RecipeIngredientFormRow = {
  rowKey: string;
  ingredientId: string;
  ingredientName: string;
  amountText: string;
  unitId: string;
  role: 'main' | 'secondary';
  optional: boolean;
};

export type RecipeStepFormRow = {
  rowKey: string;
  content: string;
};

export type RecipeFormFields = {
  id: string;
  title: string;
  language: 'vi' | 'en';
  cuisineId: string;
  servings: string;
  sourceTitle: string;
  sourceUrl: string;
  sourceAccessedOn: string;
  reviewNotesText: string;
  ingredients: RecipeIngredientFormRow[];
  steps: RecipeStepFormRow[];
};

export type PersistedRecipeDraft = {
  form: RecipeFormFields;
  baseVersion: number | null;
  baseUpdatedAt: string | null;
};

export type RecipeFormState = {
  mode: 'create' | 'edit';
  recipeId: string | null;
  status: AdminRecipeStatus;
  baseVersion: number | null;
  baseUpdatedAt: string | null;
  savedSnapshot: RecipeFormFields;
  form: RecipeFormFields;
  dirty: boolean;
  submitting: boolean;
  fieldErrors: Record<string, string>;
  submitError: string | null;
  conflictActive: boolean;
  conflictServerRecipe: AdminRecipeDetail | null;
  diffOpen: boolean;
  loadNewConfirmOpen: boolean;
  toast: { tone: 'success' | 'error'; message: string } | null;
  draftRestoredNotice: boolean;
};

export type RecipeFormAction =
  | {
      type: 'SET_FIELD';
      field: keyof Pick<
        RecipeFormFields,
        | 'id'
        | 'title'
        | 'language'
        | 'cuisineId'
        | 'servings'
        | 'sourceTitle'
        | 'sourceUrl'
        | 'sourceAccessedOn'
        | 'reviewNotesText'
      >;
      value: string;
    }
  | { type: 'ADD_INGREDIENT'; rowKey?: string }
  | { type: 'REMOVE_INGREDIENT'; index: number }
  | { type: 'MOVE_INGREDIENT'; index: number; direction: 'up' | 'down' }
  | {
      type: 'UPDATE_INGREDIENT';
      index: number;
      patch: Partial<Omit<RecipeIngredientFormRow, 'rowKey'>>;
    }
  | { type: 'ADD_STEP'; rowKey?: string }
  | { type: 'REMOVE_STEP'; index: number }
  | { type: 'MOVE_STEP'; index: number; direction: 'up' | 'down' }
  | { type: 'UPDATE_STEP'; index: number; content: string }
  | { type: 'SUBMIT_START' }
  | { type: 'SUBMIT_VALIDATION_ERROR'; errors: FieldError[]; message?: string }
  | { type: 'SUBMIT_GENERIC_ERROR'; message: string }
  | { type: 'SUBMIT_CONFLICT'; serverRecipe: AdminRecipeDetail | null }
  | { type: 'TOGGLE_DIFF'; open?: boolean }
  | { type: 'SET_LOAD_NEW_CONFIRM'; open: boolean }
  | { type: 'KEEP_LOCAL_ON_CONFLICT' }
  | { type: 'SAVE_SUCCESS'; recipe: AdminRecipeDetail; toastMessage: string }
  | { type: 'STATUS_TRANSITION_KEEP_FORM'; recipe: AdminRecipeDetail; toastMessage: string }
  | { type: 'LOAD_SERVER_RECIPE'; recipe: AdminRecipeDetail; toastMessage?: string }
  | { type: 'HYDRATE_LOCAL_DRAFT'; draft: PersistedRecipeDraft; serverRecipe?: AdminRecipeDetail }
  | { type: 'DISMISS_TOAST' };

let rowKeySeq = 1;
export function nextFormRowKey(prefix: string): string {
  rowKeySeq += 1;
  return `${prefix}-${rowKeySeq}`;
}

export function createEmptyIngredientRow(rowKey = nextFormRowKey('ing')): RecipeIngredientFormRow {
  return {
    rowKey,
    ingredientId: '',
    ingredientName: '',
    amountText: '',
    unitId: '',
    role: 'main',
    optional: false,
  };
}

export function createEmptyStepRow(rowKey = nextFormRowKey('step')): RecipeStepFormRow {
  return { rowKey, content: '' };
}

export function formFieldsFromServerRecipe(recipe: AdminRecipeDetail): RecipeFormFields {
  const orderedIngredients = sortByPosition(recipe.ingredients);
  const orderedSteps = sortByPosition(recipe.steps);
  return {
    id: recipe.id,
    title: recipe.title,
    language: recipe.language === 'en' ? 'en' : 'vi',
    cuisineId: recipe.cuisine?.id ?? '',
    servings: String(recipe.servings),
    sourceTitle: recipe.source?.title ?? '',
    sourceUrl: recipe.source?.url ?? '',
    sourceAccessedOn: recipe.source?.accessedOn ?? '',
    reviewNotesText: recipe.reviewNotes.join('\n'),
    ingredients: orderedIngredients.map((line, idx) => ({
      rowKey: `ing-init-${idx}`,
      ingredientId: line.ingredient.id,
      ingredientName: pickLocalizedName(line.ingredient, 'vi') ?? line.ingredient.id,
      amountText: line.amountText,
      unitId: line.unit?.id ?? '',
      role: line.role === 'secondary' ? 'secondary' : 'main',
      optional: Boolean(line.optional),
    })),
    steps: orderedSteps.map((step, idx) => ({
      rowKey: `step-init-${idx}`,
      content: step.content,
    })),
  };
}

export function createEmptyFormFields(defaultCuisineId = ''): RecipeFormFields {
  return {
    id: '',
    title: '',
    language: 'vi',
    cuisineId: defaultCuisineId,
    servings: '',
    sourceTitle: '',
    sourceUrl: '',
    sourceAccessedOn: '',
    reviewNotesText: '',
    ingredients: [createEmptyIngredientRow('ing-init-0')],
    steps: [createEmptyStepRow('step-init-0')],
  };
}

export function createInitialRecipeFormState(
  options:
    | { mode: 'create'; defaultCuisineId?: string }
    | { mode: 'edit'; recipe: AdminRecipeDetail },
): RecipeFormState {
  if (options.mode === 'create') {
    const empty = createEmptyFormFields(options.defaultCuisineId ?? '');
    return {
      mode: 'create',
      recipeId: null,
      status: 'draft',
      baseVersion: null,
      baseUpdatedAt: null,
      savedSnapshot: empty,
      form: empty,
      dirty: false,
      submitting: false,
      fieldErrors: {},
      submitError: null,
      conflictActive: false,
      conflictServerRecipe: null,
      diffOpen: false,
      loadNewConfirmOpen: false,
      toast: null,
      draftRestoredNotice: false,
    };
  }

  const snapshot = formFieldsFromServerRecipe(options.recipe);
  return {
    mode: 'edit',
    recipeId: options.recipe.id,
    status: options.recipe.status,
    baseVersion: options.recipe.version,
    baseUpdatedAt: options.recipe.updatedAt,
    savedSnapshot: snapshot,
    form: snapshot,
    dirty: false,
    submitting: false,
    fieldErrors: {},
    submitError: null,
    conflictActive: false,
    conflictServerRecipe: null,
    diffOpen: false,
    loadNewConfirmOpen: false,
    toast: null,
    draftRestoredNotice: false,
  };
}

export function isRecipeFormDirty(a: RecipeFormFields, b: RecipeFormFields): boolean {
  if (
    a.id !== b.id ||
    a.title !== b.title ||
    a.language !== b.language ||
    a.cuisineId !== b.cuisineId ||
    a.servings !== b.servings ||
    a.sourceTitle !== b.sourceTitle ||
    a.sourceUrl !== b.sourceUrl ||
    a.sourceAccessedOn !== b.sourceAccessedOn ||
    a.reviewNotesText !== b.reviewNotesText
  ) {
    return true;
  }
  if (a.ingredients.length !== b.ingredients.length || a.steps.length !== b.steps.length) {
    return true;
  }
  for (let i = 0; i < a.ingredients.length; i++) {
    const x = a.ingredients[i];
    const y = b.ingredients[i];
    if (
      x.ingredientId !== y.ingredientId ||
      x.amountText !== y.amountText ||
      x.unitId !== y.unitId ||
      x.role !== y.role ||
      x.optional !== y.optional
    ) {
      return true;
    }
  }
  for (let i = 0; i < a.steps.length; i++) {
    if (a.steps[i].content !== b.steps[i].content) {
      return true;
    }
  }
  return false;
}

function swapItems<T>(list: readonly T[], indexA: number, indexB: number): T[] {
  if (indexA < 0 || indexB < 0 || indexA >= list.length || indexB >= list.length || indexA === indexB) {
    return [...list];
  }
  const next = [...list];
  const tmp = next[indexA];
  next[indexA] = next[indexB];
  next[indexB] = tmp;
  return next;
}

const FIELD_TO_KEY_MAP: Record<string, string> = {
  sourceTitle: 'source.title',
  sourceUrl: 'source.url',
  sourceAccessedOn: 'source.accessedOn',
  reviewNotesText: 'reviewNotes',
};

function clearFieldErrorKeys(
  errors: Record<string, string>,
  keysToClear: readonly string[],
): Record<string, string> {
  let changed = false;
  const next = { ...errors };
  for (const key of keysToClear) {
    if (key in next) {
      delete next[key];
      changed = true;
    }
  }
  return changed ? next : errors;
}

function clearIndexedErrors(
  errors: Record<string, string>,
  prefix: 'ingredients' | 'steps',
): Record<string, string> {
  const next: Record<string, string> = {};
  let changed = false;
  for (const [k, v] of Object.entries(errors)) {
    if (k === prefix || k.startsWith(`${prefix}[`)) {
      changed = true;
      continue;
    }
    next[k] = v;
  }
  return changed ? next : errors;
}

export function mapValidationErrorsToRecord(errors: readonly FieldError[]): {
  fieldErrors: Record<string, string>;
  rootErrors: string[];
} {
  const fieldErrors: Record<string, string> = {};
  const rootErrors: string[] = [];

  for (const err of errors) {
    const rawField = err.field.trim();
    if (!rawField) {
      if (err.message) rootErrors.push(err.message);
      continue;
    }
    if (rawField.startsWith('reviewNotes[')) {
      fieldErrors.reviewNotes = fieldErrors.reviewNotes
        ? `${fieldErrors.reviewNotes}; ${err.message}`
        : err.message;
      continue;
    }
    if (!fieldErrors[rawField]) {
      fieldErrors[rawField] = err.message;
    }
  }

  return { fieldErrors, rootErrors };
}

export function recipeFormReducer(
  state: RecipeFormState,
  action: RecipeFormAction,
): RecipeFormState {
  switch (action.type) {
    case 'SET_FIELD': {
      const nextForm: RecipeFormFields = {
        ...state.form,
        [action.field]: action.value,
      };
      const mappedKey = FIELD_TO_KEY_MAP[action.field] ?? action.field;
      const clearKeys = [mappedKey];
      if (mappedKey.startsWith('source.')) {
        clearKeys.push('source');
      }
      return {
        ...state,
        form: nextForm,
        dirty: isRecipeFormDirty(nextForm, state.savedSnapshot),
        fieldErrors: clearFieldErrorKeys(state.fieldErrors, clearKeys),
        submitError: null,
      };
    }

    case 'ADD_INGREDIENT': {
      const nextForm: RecipeFormFields = {
        ...state.form,
        ingredients: [...state.form.ingredients, createEmptyIngredientRow(action.rowKey)],
      };
      return {
        ...state,
        form: nextForm,
        dirty: isRecipeFormDirty(nextForm, state.savedSnapshot),
        fieldErrors: clearFieldErrorKeys(state.fieldErrors, ['ingredients']),
        submitError: null,
      };
    }

    case 'REMOVE_INGREDIENT': {
      const nextIngredients = state.form.ingredients.filter((_, i) => i !== action.index);
      const nextForm: RecipeFormFields = {
        ...state.form,
        ingredients: nextIngredients,
      };
      return {
        ...state,
        form: nextForm,
        dirty: isRecipeFormDirty(nextForm, state.savedSnapshot),
        fieldErrors: clearIndexedErrors(state.fieldErrors, 'ingredients'),
        submitError: null,
      };
    }

    case 'MOVE_INGREDIENT': {
      const targetIndex = action.direction === 'up' ? action.index - 1 : action.index + 1;
      const nextIngredients = swapItems(state.form.ingredients, action.index, targetIndex);
      const nextForm: RecipeFormFields = {
        ...state.form,
        ingredients: nextIngredients,
      };
      return {
        ...state,
        form: nextForm,
        dirty: isRecipeFormDirty(nextForm, state.savedSnapshot),
        fieldErrors: clearIndexedErrors(state.fieldErrors, 'ingredients'),
      };
    }

    case 'UPDATE_INGREDIENT': {
      const nextIngredients = state.form.ingredients.map((row, i) =>
        i === action.index ? { ...row, ...action.patch } : row,
      );
      const nextForm: RecipeFormFields = {
        ...state.form,
        ingredients: nextIngredients,
      };
      const rowPrefix = `ingredients[${action.index}]`;
      const clearKeys = [rowPrefix, 'ingredients'];
      if ('ingredientId' in action.patch) clearKeys.push(`${rowPrefix}.ingredientId`);
      if ('amountText' in action.patch) clearKeys.push(`${rowPrefix}.amountText`);
      if ('unitId' in action.patch) clearKeys.push(`${rowPrefix}.unitId`);
      if ('role' in action.patch) clearKeys.push(`${rowPrefix}.role`);
      if ('optional' in action.patch) clearKeys.push(`${rowPrefix}.optional`);
      return {
        ...state,
        form: nextForm,
        dirty: isRecipeFormDirty(nextForm, state.savedSnapshot),
        fieldErrors: clearFieldErrorKeys(state.fieldErrors, clearKeys),
        submitError: null,
      };
    }

    case 'ADD_STEP': {
      const nextForm: RecipeFormFields = {
        ...state.form,
        steps: [...state.form.steps, createEmptyStepRow(action.rowKey)],
      };
      return {
        ...state,
        form: nextForm,
        dirty: isRecipeFormDirty(nextForm, state.savedSnapshot),
        fieldErrors: clearFieldErrorKeys(state.fieldErrors, ['steps']),
        submitError: null,
      };
    }

    case 'REMOVE_STEP': {
      const nextSteps = state.form.steps.filter((_, i) => i !== action.index);
      const nextForm: RecipeFormFields = {
        ...state.form,
        steps: nextSteps,
      };
      return {
        ...state,
        form: nextForm,
        dirty: isRecipeFormDirty(nextForm, state.savedSnapshot),
        fieldErrors: clearIndexedErrors(state.fieldErrors, 'steps'),
        submitError: null,
      };
    }

    case 'MOVE_STEP': {
      const targetIndex = action.direction === 'up' ? action.index - 1 : action.index + 1;
      const nextSteps = swapItems(state.form.steps, action.index, targetIndex);
      const nextForm: RecipeFormFields = {
        ...state.form,
        steps: nextSteps,
      };
      return {
        ...state,
        form: nextForm,
        dirty: isRecipeFormDirty(nextForm, state.savedSnapshot),
        fieldErrors: clearIndexedErrors(state.fieldErrors, 'steps'),
      };
    }

    case 'UPDATE_STEP': {
      const nextSteps = state.form.steps.map((row, i) =>
        i === action.index ? { ...row, content: action.content } : row,
      );
      const nextForm: RecipeFormFields = {
        ...state.form,
        steps: nextSteps,
      };
      return {
        ...state,
        form: nextForm,
        dirty: isRecipeFormDirty(nextForm, state.savedSnapshot),
        fieldErrors: clearFieldErrorKeys(state.fieldErrors, [`steps[${action.index}]`, 'steps']),
        submitError: null,
      };
    }

    case 'SUBMIT_START':
      return {
        ...state,
        submitting: true,
        submitError: null,
        toast: null,
      };

    case 'SUBMIT_VALIDATION_ERROR': {
      const { fieldErrors, rootErrors } = mapValidationErrorsToRecord(action.errors);
      const bannerMessage =
        rootErrors.length > 0
          ? rootErrors.join(' ')
          : action.message || getAdminMessages().recipeForm.validationFallback;
      return {
        ...state,
        submitting: false,
        fieldErrors,
        submitError: bannerMessage,
      };
    }

    case 'SUBMIT_GENERIC_ERROR':
      return {
        ...state,
        submitting: false,
        submitError: action.message,
      };

    case 'SUBMIT_CONFLICT':
      return {
        ...state,
        submitting: false,
        conflictActive: true,
        conflictServerRecipe: action.serverRecipe,
        diffOpen: action.serverRecipe ? state.diffOpen : false,
        loadNewConfirmOpen: false,
        submitError: null,
      };

    case 'TOGGLE_DIFF':
      return {
        ...state,
        diffOpen: action.open ?? !state.diffOpen,
      };

    case 'SET_LOAD_NEW_CONFIRM':
      return {
        ...state,
        loadNewConfirmOpen: action.open,
      };

    case 'KEEP_LOCAL_ON_CONFLICT':
      return {
        ...state,
        diffOpen: false,
        loadNewConfirmOpen: false,
      };

    case 'SAVE_SUCCESS': {
      const nextSnapshot = formFieldsFromServerRecipe(action.recipe);
      return {
        ...state,
        mode: 'edit',
        recipeId: action.recipe.id,
        status: action.recipe.status,
        baseVersion: action.recipe.version,
        baseUpdatedAt: action.recipe.updatedAt,
        savedSnapshot: nextSnapshot,
        form: nextSnapshot,
        dirty: false,
        submitting: false,
        fieldErrors: {},
        submitError: null,
        conflictActive: false,
        conflictServerRecipe: null,
        diffOpen: false,
        loadNewConfirmOpen: false,
        toast: { tone: 'success', message: action.toastMessage },
        draftRestoredNotice: false,
      };
    }

    case 'STATUS_TRANSITION_KEEP_FORM': {
      const nextSnapshot = formFieldsFromServerRecipe(action.recipe);
      return {
        ...state,
        mode: 'edit',
        recipeId: action.recipe.id,
        status: action.recipe.status,
        baseVersion: action.recipe.version,
        baseUpdatedAt: action.recipe.updatedAt,
        savedSnapshot: nextSnapshot,
        dirty: isRecipeFormDirty(state.form, nextSnapshot),
        submitting: false,
        fieldErrors: {},
        submitError: null,
        conflictActive: false,
        conflictServerRecipe: null,
        diffOpen: false,
        loadNewConfirmOpen: false,
        toast: { tone: 'success', message: action.toastMessage },
      };
    }

    case 'LOAD_SERVER_RECIPE': {
      const nextSnapshot = formFieldsFromServerRecipe(action.recipe);
      return {
        ...state,
        mode: 'edit',
        recipeId: action.recipe.id,
        status: action.recipe.status,
        baseVersion: action.recipe.version,
        baseUpdatedAt: action.recipe.updatedAt,
        savedSnapshot: nextSnapshot,
        form: nextSnapshot,
        dirty: false,
        submitting: false,
        fieldErrors: {},
        submitError: null,
        conflictActive: false,
        conflictServerRecipe: null,
        diffOpen: false,
        loadNewConfirmOpen: false,
        toast: action.toastMessage ? { tone: 'success', message: action.toastMessage } : state.toast,
        draftRestoredNotice: false,
      };
    }

    case 'HYDRATE_LOCAL_DRAFT': {
      const { draft, serverRecipe } = action;
      if (state.mode === 'create') {
        const dirty = isRecipeFormDirty(draft.form, state.savedSnapshot);
        return {
          ...state,
          form: draft.form,
          dirty,
          draftRestoredNotice: dirty,
        };
      }
      const versionMismatch =
        serverRecipe !== undefined &&
        draft.baseVersion !== null &&
        draft.baseVersion !== serverRecipe.version;
      const dirty = isRecipeFormDirty(draft.form, state.savedSnapshot);
      return {
        ...state,
        form: draft.form,
        baseVersion: draft.baseVersion ?? state.baseVersion,
        baseUpdatedAt: draft.baseUpdatedAt ?? state.baseUpdatedAt,
        dirty: dirty || versionMismatch,
        conflictActive: versionMismatch ? true : state.conflictActive,
        conflictServerRecipe: versionMismatch ? serverRecipe : state.conflictServerRecipe,
        draftRestoredNotice: dirty && !versionMismatch,
      };
    }

    case 'DISMISS_TOAST':
      return { ...state, toast: null };
  }
}

export function toRecipeAdminRequest(state: RecipeFormState): AdminRecipeRequest {
  const { form, mode, baseVersion } = state;
  const trimmedServings = form.servings.trim();
  const parsedServings = /^[+-]?\d+$/.test(trimmedServings)
    ? Number.parseInt(trimmedServings, 10)
    : Number.NaN;
  const servings =
    Number.isSafeInteger(parsedServings) && Math.abs(parsedServings) <= 2_147_483_647
      ? parsedServings
      : null;

  const reviewNotes = form.reviewNotesText
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);

  const payload: AdminRecipeRequest = {
    title: form.title,
    language: form.language,
    cuisineId: form.cuisineId,
    servings,
    source: {
      title: form.sourceTitle,
      url: form.sourceUrl,
      accessedOn: form.sourceAccessedOn.trim() || null,
    },
    reviewNotes,
    ingredients: form.ingredients.map((row) => ({
      ingredientId: row.ingredientId,
      // Bảo toàn nguyên văn amountText (kể cả khoảng trắng/phân số/khoảng) theo T04/T11.
      amountText: row.amountText,
      unitId: row.unitId ? row.unitId : null,
      role: row.role,
      optional: row.optional,
    })),
    steps: form.steps.map((s) => s.content),
  };

  if (mode === 'create') {
    payload.id = form.id;
  } else if (baseVersion !== null) {
    payload.version = baseVersion;
  }

  return payload;
}

export type RecipeDiffEntry = {
  label: string;
  yours: string;
  server: string;
};

export function computeRecipeDiff(
  yours: RecipeFormFields,
  serverRecipe: AdminRecipeDetail,
  catalog: PublicCatalog | null,
): RecipeDiffEntry[] {
  const admRf = getAdminMessages().recipeForm;
  const d = admRf.diff;
  const serverForm = formFieldsFromServerRecipe(serverRecipe);
  const cuisineMap = new Map(
    (catalog?.cuisines ?? []).map((c) => [c.id, pickLocalizedName(c, 'vi') ?? c.id]),
  );
  const unitMap = new Map(
    (catalog?.units ?? []).map((u) => [u.id, pickLocalizedName(u, 'vi') ?? u.id]),
  );

  const diffs: RecipeDiffEntry[] = [];
  const checkText = (label: string, a: string, b: string) => {
    if (a !== b) diffs.push({ label, yours: a || '—', server: b || '—' });
  };

  checkText(d.title, yours.title, serverForm.title);
  checkText(
    d.language,
    yours.language === 'en' ? admRf.languageEn : admRf.languageVi,
    serverForm.language === 'en' ? admRf.languageEn : admRf.languageVi,
  );
  checkText(
    d.cuisine,
    cuisineMap.get(yours.cuisineId) ?? yours.cuisineId,
    cuisineMap.get(serverForm.cuisineId) ?? serverForm.cuisineId,
  );
  checkText(d.servings, yours.servings, serverForm.servings);
  checkText(d.sourceTitle, yours.sourceTitle, serverForm.sourceTitle);
  checkText(d.sourceUrl, yours.sourceUrl, serverForm.sourceUrl);
  checkText(d.sourceAccessedOn, yours.sourceAccessedOn, serverForm.sourceAccessedOn);
  checkText(d.reviewNotes, yours.reviewNotesText, serverForm.reviewNotesText);

  const formatIngs = (rows: readonly RecipeIngredientFormRow[]) =>
    rows
      .map((r, i) => {
        const name = r.ingredientName || r.ingredientId || d.unselectedIng;
        const unit = r.unitId ? ` ${unitMap.get(r.unitId) ?? r.unitId}` : '';
        const role = r.role === 'main' ? d.roleMain : d.roleSecondary;
        const opt = r.optional ? d.optionalSuffix : '';
        return `${i + 1}. ${name}: ${r.amountText}${unit} (${role}${opt})`;
      })
      .join('\n');

  const yourIngStr = formatIngs(yours.ingredients);
  const serverIngStr = formatIngs(serverForm.ingredients);
  if (yourIngStr !== serverIngStr) {
    diffs.push({ label: d.ingredients, yours: yourIngStr || '—', server: serverIngStr || '—' });
  }

  const formatSteps = (rows: readonly RecipeStepFormRow[]) =>
    rows.map((s, i) => `${i + 1}. ${s.content}`).join('\n');
  const yourStepStr = formatSteps(yours.steps);
  const serverStepStr = formatSteps(serverForm.steps);
  if (yourStepStr !== serverStepStr) {
    diffs.push({ label: d.steps, yours: yourStepStr || '—', server: serverStepStr || '—' });
  }

  if (diffs.length === 0) {
    diffs.push({
      label: d.serverVersion,
      yours: d.sameAsLatest,
      server: `v${serverRecipe.version} (${formatAdminDateTime(serverRecipe.updatedAt)})`,
    });
  }

  return diffs;
}

export function isValidPersistedDraft(raw: unknown): raw is PersistedRecipeDraft {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const candidate = raw as Partial<PersistedRecipeDraft>;
  if (!candidate.form || typeof candidate.form !== 'object') return false;
  const f = candidate.form as Partial<RecipeFormFields>;
  return (
    typeof f.id === 'string' &&
    typeof f.title === 'string' &&
    (f.language === 'vi' || f.language === 'en') &&
    typeof f.cuisineId === 'string' &&
    typeof f.servings === 'string' &&
    typeof f.sourceTitle === 'string' &&
    typeof f.sourceUrl === 'string' &&
    typeof f.sourceAccessedOn === 'string' &&
    typeof f.reviewNotesText === 'string' &&
    Array.isArray(f.ingredients) &&
    Array.isArray(f.steps)
  );
}
