import { describe, expect, it } from 'vitest';
import type { PublicRecipeDetail } from '@/lib/recipe/detail';
import { buildRecipeJsonLd, serializeRecipeJsonLd } from './recipeJsonLd';

const SAMPLE_RECIPE: PublicRecipeDetail = {
  id: 'canh-ca-chua-trung',
  title: 'Canh cà chua trứng',
  language: 'vi',
  servings: 4,
  cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
  ingredients: [
    {
      position: 2,
      ingredient: { id: 'egg', name: { vi: 'Trứng', en: 'Egg' } },
      amountText: '2',
      unit: { id: 'piece', name: { vi: 'quả', en: 'piece' } },
      role: 'main',
      optional: false,
    },
    {
      position: 1,
      ingredient: { id: 'tomato', name: { vi: 'Cà chua', en: 'Tomato' } },
      amountText: '300',
      unit: { id: 'g', name: { vi: 'g', en: 'g' } },
      role: 'main',
      optional: false,
    },
    {
      position: 3,
      ingredient: { id: 'scallion', name: { vi: 'Hành lá', en: 'Scallion' } },
      amountText: 'Theo thích',
      unit: null,
      role: 'secondary',
      optional: true,
    },
  ],
  steps: [
    { position: 2, content: 'Đổ trứng vào khuấy nhẹ và tắt bếp.' },
    { position: 1, content: 'Xào mềm cà chua rồi thêm nước đun sôi.' },
  ],
  source: {
    title: 'Vicky Pham — Tomato Egg Drop Soup',
    url: 'https://www.vickypham.com/blog/vietnamese-tomato-egg-drop-soup-canh-ca-chua-trung',
    accessedOn: '2026-12-15',
  },
  updatedAt: '2026-12-17T10:00:00Z',
};

function collectAllKeys(node: unknown, out = new Set<string>()): Set<string> {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectAllKeys(item, out);
    return out;
  }
  for (const [k, v] of Object.entries(node)) {
    out.add(k);
    collectAllKeys(v, out);
  }
  return out;
}

describe('buildRecipeJsonLd & serializeRecipeJsonLd', () => {
  it('builds valid schema.org Recipe from genuine T08 fields in position order with zero author/image inference', () => {
    const jsonLd = buildRecipeJsonLd(SAMPLE_RECIPE, {
      canonicalPath: '/vi/recipes/canh-ca-chua-trung',
    });

    expect(jsonLd).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Recipe',
      name: 'Canh cà chua trứng',
      inLanguage: 'vi',
      url: '/vi/recipes/canh-ca-chua-trung',
      description: 'Canh cà chua trứng (4 phần). Nguyên liệu chính: Cà chua, Trứng.',
      recipeYield: '4 phần',
      recipeCuisine: 'Việt',
      recipeIngredient: ['300 g Cà chua', '2 quả Trứng', 'Theo thích Hành lá'],
      recipeInstructions: [
        { '@type': 'HowToStep', position: 1, text: 'Xào mềm cà chua rồi thêm nước đun sôi.' },
        { '@type': 'HowToStep', position: 2, text: 'Đổ trứng vào khuấy nhẹ và tắt bếp.' },
      ],
      dateModified: '2026-12-17T10:00:00Z',
      isBasedOn: {
        '@type': 'CreativeWork',
        name: 'Vicky Pham — Tomato Egg Drop Soup',
        url: 'https://www.vickypham.com/blog/vietnamese-tomato-egg-drop-soup-canh-ca-chua-trung',
      },
    });

    // PO 18/12/2026: no author/creator/publisher/image or fabricated fields anywhere in JSON-LD
    const keys = collectAllKeys(jsonLd);
    expect(keys.has('author')).toBe(false);
    expect(keys.has('creator')).toBe(false);
    expect(keys.has('publisher')).toBe(false);
    expect(keys.has('image')).toBe(false);
    expect(keys.has('aggregateRating')).toBe(false);
    expect(keys.has('prepTime')).toBe(false);
    expect(keys.has('cookTime')).toBe(false);
  });

  it('omits recipeCuisine when unclassified and strips non-https or credentialed source URLs', () => {
    const unclassifiedUnsafeSource: PublicRecipeDetail = {
      ...SAMPLE_RECIPE,
      language: 'en',
      servings: 1,
      cuisine: null,
      source: {
        title: 'Editorial Reference',
        url: 'javascript:alert(1)',
        accessedOn: null,
      },
      updatedAt: '',
    };

    const jsonLd = buildRecipeJsonLd(unclassifiedUnsafeSource);
    expect(jsonLd.recipeCuisine).toBeUndefined();
    expect(jsonLd.dateModified).toBeUndefined();
    expect(jsonLd.recipeYield).toBe('1 serving');
    expect(jsonLd.recipeIngredient).toEqual(['300 g Tomato', '2 piece Egg', 'Theo thích Scallion']);
    expect(jsonLd.isBasedOn).toEqual({
      '@type': 'CreativeWork',
      name: 'Editorial Reference',
    });

    const httpOnlyNoTitle: PublicRecipeDetail = {
      ...unclassifiedUnsafeSource,
      source: { title: '   ', url: 'http://insecure.example.com/r', accessedOn: '2026-12-15' },
    };
    expect(buildRecipeJsonLd(httpOnlyNoTitle).isBasedOn).toBeUndefined();

    const credentialedHttps: PublicRecipeDetail = {
      ...unclassifiedUnsafeSource,
      source: { title: null, url: 'https://user:secret@example.com/r', accessedOn: null },
    };
    expect(buildRecipeJsonLd(credentialedHttps).isBasedOn).toBeUndefined();
  });

  it('neutralizes </script>, <!--, &, and line-separator payloads while preserving valid JSON round-trip', () => {
    const adversarial: PublicRecipeDetail = {
      ...SAMPLE_RECIPE,
      title: 'Canh </script><script>alert("xss")</script> & trứng\u2028ngon\u2029lắm',
      steps: [
        {
          position: 1,
          content: '<!-- comment --> Khuấy </SCRIPT > & nêm <img src=x onerror=alert(1)>.',
        },
      ],
      source: {
        title: 'Nguồn </script> & Co.',
        url: 'https://example.com/recipe?a=1&b=2',
        accessedOn: null,
      },
    };

    const built = buildRecipeJsonLd(adversarial);
    const serialized = serializeRecipeJsonLd(built);

    expect(serialized).not.toContain('<');
    expect(serialized).not.toContain('>');
    expect(serialized).not.toContain('&');
    expect(serialized).not.toContain('\u2028');
    expect(serialized).not.toContain('\u2029');
    expect(serialized.toLowerCase()).not.toContain('</script');

    const parsed = JSON.parse(serialized) as ReturnType<typeof buildRecipeJsonLd>;
    expect(parsed).toEqual(built);
    expect(parsed.name).toBe(adversarial.title);
    expect(parsed.recipeInstructions[0]?.text).toBe(adversarial.steps[0]?.content);
  });
});
