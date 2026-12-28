package com.whattocook.post;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;

import com.whattocook.catalog.CatalogLookup;
import com.whattocook.catalog.CatalogRepositories.CatalogIdProjection;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.common.validation.ValidationResult.Violation;
import com.whattocook.member.MemberAccount;
import com.whattocook.member.MemberAccountRepository;
import com.whattocook.member.MemberFollowRepository;
import com.whattocook.post.PostMemberController.CreatePostRequest;
import com.whattocook.post.PostMemberController.MemberPostDto;
import com.whattocook.post.PostMemberController.MemberPostListResponse;
import com.whattocook.post.PostMemberController.PostIngredientLineInput;
import com.whattocook.post.PostMemberController.PostRecipeInput;
import com.whattocook.post.PostMemberController.PostSourceInput;
import com.whattocook.post.PostMemberController.UpdatePostRequest;
import com.whattocook.post.PostPublicController.PublicPostDto;
import com.whattocook.post.PostRateLimiter.Action;
import com.whattocook.post.PostRepository.BatchIngredientLineRow;
import com.whattocook.post.PostRepository.BatchStepRow;
import com.whattocook.post.PostRepository.PostHeaderRow;
import com.whattocook.post.PostValidator.PostCursor;
import com.whattocook.post.PostVideoParser.ParsedVideo;
import com.whattocook.post.PostVisibilityPolicy.Access;
import com.whattocook.post.PostVisibilityPolicy.Viewer;
import com.whattocook.recipe.Recipe;
import com.whattocook.recipe.RecipeDraft;
import com.whattocook.recipe.RecipeDraft.IngredientLineDraft;
import com.whattocook.recipe.RecipeDraft.SourceDraft;
import com.whattocook.recipe.RecipeIngredient;
import com.whattocook.recipe.RecipePublicController.RecipeDetailDto;
import com.whattocook.recipe.RecipePublicService;
import com.whattocook.recipe.RecipeRepository.PublicIngredientLineRow;
import com.whattocook.recipe.RecipeRepository.PublicRecipeHeaderRow;
import com.whattocook.recipe.RecipeRepository.PublicStepRow;
import com.whattocook.recipe.RecipeStatus;
import com.whattocook.recipe.RecipeValidator;
import jakarta.persistence.EntityManager;
import jakarta.persistence.OptimisticLockException;
import jakarta.persistence.PersistenceException;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.OptionalLong;
import java.util.Set;
import java.util.function.Supplier;
import org.hibernate.StaleStateException;
import org.hibernate.exception.ConstraintViolationException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;

/**
 * Nghiệp vụ bài đăng cộng đồng (T32):
 * - Tạo bài + công thức (nếu có) trong một transaction; ID công thức do server sinh.
 * - Quyền xem theo {@link PostVisibilityPolicy}; 404 đồng nhất khi không tồn tại hoặc không đủ quyền.
 * - Thứ tự khóa nhất quán với T31: {@code post -> recipe}.
 * - Tuyệt đối không gọi {@code ViewAnalyticsService.recordPublicView} từ trong transaction này.
 */
@Service
public class PostService {

    static final String HIDDEN_NOTICE_TEXT = "Bài viết đã bị ẩn.";
    static final int MAX_RECIPE_SLUG_ATTEMPTS = 5;
    private static final String VALIDATION_PLACEHOLDER_SLUG = "post-recipe-validation";
    private static final SourceDraft EMPTY_SOURCE = new SourceDraft(null, null, null);

    private final PostRepository posts;
    private final UnitRepository catalogIds;
    private final MemberFollowRepository follows;
    private final MemberAccountRepository accounts;
    private final RecipeValidator recipeValidator;
    private final PostValidator postValidator;
    private final PostRateLimiter rateLimiter;
    private final QuantitySuggestionService quantitySuggestions;
    private final EntityManager entityManager;
    private final TransactionTemplate txTemplate;
    private final Clock clock;
    private final int defaultListSize;
    private final int maxListSize;

    @Autowired
    public PostService(
            PostRepository posts,
            UnitRepository catalogIds,
            MemberFollowRepository follows,
            MemberAccountRepository accounts,
            RecipeValidator recipeValidator,
            PostValidator postValidator,
            PostRateLimiter rateLimiter,
            QuantitySuggestionService quantitySuggestions,
            EntityManager entityManager,
            PlatformTransactionManager transactionManager,
            Clock clock,
            @Value("${whattocook.post.list.default-size:20}") int defaultListSize,
            @Value("${whattocook.post.list.max-size:50}") int maxListSize) {
        if (defaultListSize <= 0 || maxListSize < defaultListSize) {
            throw new IllegalArgumentException("Cấu hình kích thước trang bài đăng không hợp lệ");
        }
        this.posts = posts;
        this.catalogIds = catalogIds;
        this.follows = follows;
        this.accounts = accounts;
        this.recipeValidator = recipeValidator;
        this.postValidator = postValidator;
        this.rateLimiter = rateLimiter;
        this.quantitySuggestions = quantitySuggestions;
        this.entityManager = entityManager;
        this.txTemplate = new TransactionTemplate(Objects.requireNonNull(transactionManager, "transactionManager"));
        this.clock = Objects.requireNonNull(clock, "clock");
        this.defaultListSize = defaultListSize;
        this.maxListSize = maxListSize;
    }

    public MemberPostDto createPost(long memberId, CreatePostRequest request) {
        checkRateLimit(memberId, Action.CREATE);
        if (request == null) {
            throw validationFailed(List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }

        List<FieldError> errors = new ArrayList<>();
        String body = postValidator.validateAndNormalizeBody(request.body(), errors);
        PostVisibility visibility = postValidator.parseVisibility(request.visibility(), errors);
        if (request.recipe() != null) {
            validateCommunityRecipe(toDraft(VALIDATION_PLACEHOLDER_SLUG, request.recipe()), errors);
        }
        ParsedVideo parsedVideo = request.video() == null
                ? null
                : PostVideoParser.parseAndValidate(request.video().url(), errors);
        if (!errors.isEmpty()) {
            throw validationFailed(errors);
        }

        if (request.recipe() == null) {
            return txTemplate.execute(
                    status -> createPostInTransaction(memberId, body, visibility, null, parsedVideo));
        }
        return executeWithRecipeSlugRetry(
                () -> txTemplate.execute(status ->
                        createPostInTransaction(memberId, body, visibility, request.recipe(), parsedVideo)));
    }

    private MemberPostDto createPostInTransaction(
            long memberId,
            String body,
            PostVisibility visibility,
            PostRecipeInput recipeInput,
            ParsedVideo parsedVideo) {
        Instant now = clock.instant();
        String recipeId = recipeInput == null ? null : persistApprovedCommunityRecipe(memberId, recipeInput, now);
        Post post = new Post(memberId, body, visibility, recipeId, now);
        if (parsedVideo != null) {
            post.applyVideo(parsedVideo, now);
        }
        posts.saveAndFlush(post);
        acquireRateLimitOrThrow(memberId, Action.CREATE);
        return loadMemberPostDto(post.getId(), memberId);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public MemberPostDto getMemberPost(long viewerMemberId, long postId) {
        PostHeaderRow row = posts.findPostHeaderById(postId).orElseThrow(PostMemberController::postNotFound);
        boolean mutualFollow = needsMutualCheck(row, viewerMemberId)
                && follows.areMutualFriends(viewerMemberId, row.getAuthorMemberId());
        Access access = PostVisibilityPolicy.access(
                new PostVisibilityPolicy.PostView(row.getAuthorMemberId(), row.getVisibility(), row.getStatus()),
                Viewer.member(viewerMemberId),
                mutualFollow);
        if (access == Access.DENIED) {
            throw PostMemberController.postNotFound();
        }
        boolean isAuthor = row.getAuthorMemberId() != null && row.getAuthorMemberId().longValue() == viewerMemberId;
        if (access == Access.HIDDEN_NOTICE_ONLY) {
            return hiddenMemberDto(row, isAuthor);
        }
        RecipeDetailDto recipe = loadApprovedRecipe(row.getRecipeId());
        return toMemberDto(row, isAuthor, recipe);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public MemberPostListResponse listMyPosts(long memberId, String rawCursor, Integer requestedSize) {
        List<FieldError> errors = new ArrayList<>();
        int pageSize = defaultListSize;
        if (requestedSize != null) {
            if (requestedSize > maxListSize) {
                errors.add(new FieldError("size", LIMIT_EXCEEDED, "size không được vượt quá " + maxListSize));
            } else {
                pageSize = requestedSize;
            }
        }
        PostCursor cursor = postValidator.decodeCursor(rawCursor, errors);
        if (!errors.isEmpty()) {
            throw validationFailed(errors);
        }

        PageRequest limitPlusOne = PageRequest.of(0, pageSize + 1);
        List<PostHeaderRow> rows = cursor == null
                ? posts.findMineFirstPage(memberId, limitPlusOne)
                : posts.findMineAfterCursor(memberId, cursor.createdAt(), cursor.id(), limitPlusOne);

        boolean hasMore = rows.size() > pageSize;
        List<PostHeaderRow> pageRows = hasMore ? rows.subList(0, pageSize) : rows;
        String nextCursor = null;
        if (hasMore && !pageRows.isEmpty()) {
            PostHeaderRow last = pageRows.get(pageRows.size() - 1);
            nextCursor = postValidator.encodeCursor(last.getCreatedAt(), last.getId());
        }

        List<String> activeRecipeIds = new ArrayList<>();
        for (PostHeaderRow row : pageRows) {
            if (row.getStatus() == PostStatus.PUBLISHED && row.getRecipeId() != null) {
                activeRecipeIds.add(row.getRecipeId());
            }
        }
        Map<String, RecipeDetailDto> recipeMap = loadApprovedRecipesByIds(activeRecipeIds);

        List<MemberPostDto> items = new ArrayList<>(pageRows.size());
        for (PostHeaderRow row : pageRows) {
            if (row.getStatus() == PostStatus.HIDDEN) {
                items.add(hiddenMemberDto(row, true));
            } else {
                RecipeDetailDto recipe = row.getRecipeId() == null ? null : recipeMap.get(row.getRecipeId());
                items.add(toMemberDto(row, true, recipe));
            }
        }
        return new MemberPostListResponse(items, nextCursor, hasMore);
    }

    public MemberPostDto updatePost(long memberId, long postId, UpdatePostRequest request) {
        checkRateLimit(memberId, Action.EDIT);
        if (request == null) {
            throw validationFailed(List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }

        List<FieldError> errors = new ArrayList<>();
        postValidator.validateVersion(request.version(), errors);
        String body = postValidator.validateAndNormalizeBody(request.body(), errors);
        PostVisibility visibility = postValidator.parseVisibility(request.visibility(), errors);
        boolean removeRecipe = Boolean.TRUE.equals(request.removeRecipe());
        if (removeRecipe && request.recipe() != null) {
            errors.add(new FieldError(
                    "removeRecipe", INVALID_PARAMETER, "Không thể vừa gửi recipe vừa đặt removeRecipe=true"));
        }
        if (request.recipe() != null) {
            validateCommunityRecipe(toDraft(VALIDATION_PLACEHOLDER_SLUG, request.recipe()), errors);
        }
        boolean removeVideo = Boolean.TRUE.equals(request.removeVideo());
        if (removeVideo && request.video() != null) {
            errors.add(new FieldError(
                    "removeVideo", INVALID_PARAMETER, "Không thể vừa gửi video vừa đặt removeVideo=true"));
        }
        ParsedVideo parsedVideo = request.video() == null
                ? null
                : PostVideoParser.parseAndValidate(request.video().url(), errors);
        if (!errors.isEmpty()) {
            throw validationFailed(errors);
        }

        return executeWithRecipeSlugRetry(() -> txTemplate.execute(status ->
                updatePostInTransaction(
                        memberId, postId, request, body, visibility, removeRecipe, parsedVideo, removeVideo)));
    }

    private MemberPostDto updatePostInTransaction(
            long memberId,
            long postId,
            UpdatePostRequest request,
            String body,
            PostVisibility visibility,
            boolean removeRecipe,
            ParsedVideo parsedVideo,
            boolean removeVideo) {
        Post post = lockOwnedPostOrThrow(memberId, postId, request.version());
        Instant now = clock.instant();
        Recipe updatedRecipe = null;
        boolean recipeChanged = false;
        if (removeRecipe) {
            recipeChanged = true;
            updatedRecipe = withdrawLinkedRecipe(post, now);
        } else if (request.recipe() != null) {
            recipeChanged = true;
            if (post.getRecipeId() != null) {
                Recipe existingRecipe = posts.findRecipeByIdForUpdate(post.getRecipeId())
                        .orElseThrow(() -> new IllegalStateException("Linked recipe missing: " + post.getRecipeId()));
                RecipeDraft draft = toDraft(existingRecipe.getId(), request.recipe());
                SourceDraft src = sourceOrEmpty(draft);
                existingRecipe.updateContent(
                        draft.title(),
                        draft.language(),
                        draft.cuisineId(),
                        draft.servings(),
                        src.title(),
                        src.url(),
                        src.accessedOn(),
                        null,
                        toEntityIngredients(draft.ingredients()),
                        List.copyOf(draft.steps()),
                        now);
                if (existingRecipe.getStatus() != RecipeStatus.APPROVED) {
                    existingRecipe.changeStatus(RecipeStatus.APPROVED, now);
                }
                updatedRecipe = existingRecipe;
            } else {
                String createdRecipeId = persistApprovedCommunityRecipe(memberId, request.recipe(), now);
                post.attachRecipe(createdRecipeId, now);
            }
        }

        if (removeVideo) {
            post.clearVideo(now);
        } else if (parsedVideo != null) {
            post.applyVideo(parsedVideo, now);
        }

        // Sửa bài đang hidden tuyệt đối không tự bỏ ẩn (Post.updateContent giữ nguyên status).
        post.updateContent(body, visibility, now);
        flushOrThrowConflict(post);
        if (recipeChanged) {
            quantitySuggestions.obsoleteInapplicableAfterRecipeChange(post, updatedRecipe);
        }

        acquireRateLimitOrThrow(memberId, Action.EDIT);
        return loadMemberPostDto(post.getId(), memberId);
    }

    @Transactional(rollbackFor = Exception.class)
    public void deletePost(long memberId, long postId, Long version) {
        checkRateLimit(memberId, Action.EDIT);
        List<FieldError> errors = new ArrayList<>();
        postValidator.validateVersion(version, errors);
        if (!errors.isEmpty()) {
            throw validationFailed(errors);
        }

        Post post = lockOwnedPostOrThrow(memberId, postId, version);
        Instant now = clock.instant();
        withdrawLinkedRecipe(post, now);
        post.markDeleted(now);
        flushOrThrowConflict(post);

        acquireRateLimitOrThrow(memberId, Action.EDIT);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PublicPostDto getPublicPost(long postId) {
        PostHeaderRow row = posts.findPostHeaderById(postId).orElseThrow(PostPublicController::postNotFound);
        Access access = PostVisibilityPolicy.access(
                new PostVisibilityPolicy.PostView(row.getAuthorMemberId(), row.getVisibility(), row.getStatus()),
                Viewer.guest(),
                false);
        if (access != Access.FULL) {
            throw PostPublicController.postNotFound();
        }
        return new PublicPostDto(
                row.getId(),
                row.getAuthorMemberId(),
                row.getAuthorDisplayName(),
                row.getBody(),
                row.getVisibility().dbValue(),
                loadApprovedRecipe(row.getRecipeId()),
                toVideoDto(row.getVideoProvider(), row.getVideoId(), row.getVideoSourceUrl()),
                row.getCreatedAt(),
                row.getUpdatedAt(), row.getStatus() == PostStatus.PUBLISHED ? row.getCommentCount() : 0);
    }

    private MemberPostDto loadMemberPostDto(long postId, long viewerMemberId) {
        PostHeaderRow row = posts.findPostHeaderById(postId).orElseThrow(PostMemberController::postNotFound);
        boolean isAuthor = row.getAuthorMemberId() != null && row.getAuthorMemberId().longValue() == viewerMemberId;
        if (row.getStatus() == PostStatus.HIDDEN) {
            return hiddenMemberDto(row, isAuthor);
        }
        return toMemberDto(row, isAuthor, loadApprovedRecipe(row.getRecipeId()));
    }

    private MemberPostDto loadLatestForConflict(Post post) {
        String authorName = post.getAuthorMemberId() == null
                ? null
                : accounts.findById(post.getAuthorMemberId()).map(MemberAccount::getDisplayName).orElse(null);
        boolean hidden = post.getStatus() == PostStatus.HIDDEN;
        return new MemberPostDto(
                post.getId(),
                true,
                post.getAuthorMemberId(),
                authorName,
                hidden ? null : post.getBody(),
                post.getVisibility().dbValue(),
                post.getStatus().dbValue(),
                hidden ? HIDDEN_NOTICE_TEXT : null,
                hidden ? null : loadApprovedRecipe(post.getRecipeId()),
                hidden ? null : toVideoDto(post.getVideoProvider(), post.getVideoId(), post.getVideoSourceUrl()),
                post.getVersion(),
                post.getCreatedAt(),
                post.getUpdatedAt(), hidden ? 0 : posts.findPostHeaderById(post.getId()).orElseThrow().getCommentCount());
    }

    private Post lockOwnedPostOrThrow(long memberId, long postId, Long expectedVersion) {
        // Thứ tự khóa bắt buộc như T31: post (FOR UPDATE) -> recipe (FOR UPDATE).
        Post post = posts.findByIdForUpdate(postId).orElseThrow(PostMemberController::postNotFound);
        if (!Objects.equals(post.getAuthorMemberId(), memberId) || post.getStatus() == PostStatus.DELETED) {
            throw PostMemberController.postNotFound();
        }
        if (!Objects.equals(expectedVersion, post.getVersion())) {
            throw staleVersion(loadLatestForConflict(post));
        }
        return post;
    }

    private Recipe withdrawLinkedRecipe(Post post, Instant now) {
        if (post.getRecipeId() == null) {
            return null;
        }
        Recipe linked = posts.findRecipeByIdForUpdate(post.getRecipeId())
                .orElseThrow(() -> new IllegalStateException("Linked recipe missing: " + post.getRecipeId()));
        if (linked.getStatus() != RecipeStatus.WITHDRAWN) {
            linked.changeStatus(RecipeStatus.WITHDRAWN, now);
        }
        return linked;
    }

    private String persistApprovedCommunityRecipe(long memberId, PostRecipeInput input, Instant now) {
        String generatedId = postValidator.generateRecipeSlug(input.title());
        RecipeDraft draft = toDraft(generatedId, input);
        SourceDraft src = sourceOrEmpty(draft);
        Recipe recipe = new Recipe(
                draft.id(),
                draft.title(),
                draft.language(),
                draft.cuisineId(),
                draft.servings(),
                RecipeStatus.APPROVED,
                memberId,
                src.title(),
                src.url(),
                src.accessedOn(),
                null,
                toEntityIngredients(draft.ingredients()),
                List.copyOf(draft.steps()),
                now);
        entityManager.persist(recipe);
        entityManager.flush();
        return recipe.getId();
    }

    private <T> T executeWithRecipeSlugRetry(Supplier<T> attemptAction) {
        for (int attempt = 1; attempt <= MAX_RECIPE_SLUG_ATTEMPTS; attempt++) {
            try {
                return attemptAction.get();
            } catch (PersistenceException | DataIntegrityViolationException ex) {
                if (!isRecipePrimaryKeyViolation(ex)) {
                    throw ex;
                }
                if (attempt == MAX_RECIPE_SLUG_ATTEMPTS) {
                    throw recipeIdConflict();
                }
            }
        }
        throw recipeIdConflict();
    }

    private static boolean isRecipePrimaryKeyViolation(Throwable ex) {
        Set<Throwable> visited = Collections.newSetFromMap(new IdentityHashMap<>());
        for (Throwable cur = ex; cur != null && visited.add(cur); cur = cur.getCause()) {
            if (cur instanceof ConstraintViolationException cve) {
                SQLException sqlEx = cve.getSQLException();
                String sqlState = sqlEx != null ? sqlEx.getSQLState() : cve.getSQLState();
                String constraint = normalizeConstraintName(cve.getConstraintName());
                if ("23505".equals(sqlState) && "recipe_pkey".equalsIgnoreCase(constraint)) {
                    return true;
                }
            }
            if (cur instanceof SQLException sqlEx && "23505".equals(sqlEx.getSQLState())) {
                String msg = sqlEx.getMessage();
                if (msg != null && msg.toLowerCase(Locale.ROOT).contains("recipe_pkey")) {
                    return true;
                }
            }
        }
        return false;
    }

    private static String normalizeConstraintName(String raw) {
        if (raw == null) {
            return null;
        }
        int dot = raw.lastIndexOf('.');
        String unquoted = dot >= 0 ? raw.substring(dot + 1) : raw;
        return unquoted.replace("\"", "");
    }

    private static SourceDraft sourceOrEmpty(RecipeDraft draft) {
        return draft.source() == null ? EMPTY_SOURCE : draft.source();
    }

    private RecipeDetailDto loadApprovedRecipe(String recipeId) {
        return recipeId == null ? null : loadApprovedRecipesByIds(List.of(recipeId)).get(recipeId);
    }

    private Map<String, RecipeDetailDto> loadApprovedRecipesByIds(Collection<String> recipeIds) {
        if (recipeIds == null || recipeIds.isEmpty()) {
            return Map.of();
        }
        List<PublicRecipeHeaderRow> headers = posts.findRecipeHeadersByIdsAndStatus(recipeIds, RecipeStatus.APPROVED);
        if (headers.isEmpty()) {
            return Map.of();
        }
        List<String> activeIds = headers.stream().map(PublicRecipeHeaderRow::getId).toList();
        List<BatchIngredientLineRow> allIngredients =
                posts.findRecipeIngredientsByIdsAndStatus(activeIds, RecipeStatus.APPROVED);
        List<BatchStepRow> allSteps =
                posts.findRecipeStepsByIdsAndStatus(activeIds, RecipeStatus.APPROVED.dbValue());

        Map<String, List<PublicIngredientLineRow>> ingByRecipe = new HashMap<>();
        for (BatchIngredientLineRow row : allIngredients) {
            ingByRecipe.computeIfAbsent(row.getRecipeId(), k -> new ArrayList<>()).add(row);
        }
        Map<String, List<PublicStepRow>> stepsByRecipe = new HashMap<>();
        for (BatchStepRow row : allSteps) {
            stepsByRecipe.computeIfAbsent(row.getRecipeId(), k -> new ArrayList<>()).add(row);
        }

        Map<String, RecipeDetailDto> result = new HashMap<>(headers.size());
        for (PublicRecipeHeaderRow header : headers) {
            result.put(
                    header.getId(),
                    RecipePublicService.toDetailDto(
                            header,
                            ingByRecipe.getOrDefault(header.getId(), List.of()),
                            stepsByRecipe.getOrDefault(header.getId(), List.of())));
        }
        return result;
    }

    private void validateCommunityRecipe(RecipeDraft draft, List<FieldError> errors) {
        ValidationResult result = recipeValidator.validateForCommunity(draft, loadCatalogLookup());
        for (Violation v : result.errors()) {
            String field = v.path().isEmpty() ? "recipe" : "recipe." + v.path();
            errors.add(new FieldError(field, v.code(), v.message()));
        }
    }

    private CatalogLookup loadCatalogLookup() {
        Set<String> cuisines = new HashSet<>();
        Set<String> units = new HashSet<>();
        Set<String> ingredients = new HashSet<>();
        for (CatalogIdProjection row : catalogIds.findAllCatalogIds()) {
            switch (row.getKind()) {
                case "C" -> cuisines.add(row.getId());
                case "U" -> units.add(row.getId());
                case "I" -> ingredients.add(row.getId());
                default -> {}
            }
        }
        return CatalogLookup.of(ingredients, units, cuisines);
    }

    private void checkRateLimit(long memberId, Action action) {
        OptionalLong blocked = rateLimiter.checkBlocked(memberId, action);
        if (blocked.isPresent()) {
            throw tooManyRequests(blocked.getAsLong());
        }
    }

    private void acquireRateLimitOrThrow(long memberId, Action action) {
        OptionalLong blocked = rateLimiter.tryAcquire(memberId, action);
        if (blocked.isPresent()) {
            throw tooManyRequests(blocked.getAsLong());
        }
    }

    private void flushOrThrowConflict(Post post) {
        try {
            entityManager.flush();
        } catch (OptimisticLockingFailureException | OptimisticLockException | StaleStateException ex) {
            throw staleVersion(loadLatestForConflict(post));
        }
    }

    private static boolean needsMutualCheck(PostHeaderRow row, long viewerMemberId) {
        return row.getStatus() == PostStatus.PUBLISHED
                && row.getVisibility() == PostVisibility.FRIENDS
                && row.getAuthorMemberId() != null
                && row.getAuthorMemberId().longValue() != viewerMemberId;
    }

    private static MemberPostDto hiddenMemberDto(PostHeaderRow row, boolean isAuthor) {
        return buildMemberDto(row, isAuthor, null, HIDDEN_NOTICE_TEXT, null, null);
    }

    private static MemberPostDto toMemberDto(PostHeaderRow row, boolean isAuthor, RecipeDetailDto recipe) {
        return buildMemberDto(
                row,
                isAuthor,
                row.getBody(),
                null,
                recipe,
                toVideoDto(row.getVideoProvider(), row.getVideoId(), row.getVideoSourceUrl()));
    }

    private static PostVideoDto toVideoDto(PostVideoProvider provider, String videoId, String sourceUrl) {
        if (provider == null || sourceUrl == null) {
            return null;
        }
        return new PostVideoDto(
                provider.dbValue(),
                videoId,
                sourceUrl,
                PostVideoParser.isEmbeddable(provider, videoId));
    }

    private static MemberPostDto buildMemberDto(
            PostHeaderRow row,
            boolean isAuthor,
            String body,
            String hiddenNotice,
            RecipeDetailDto recipe,
            PostVideoDto video) {
        return new MemberPostDto(
                row.getId(),
                isAuthor,
                row.getAuthorMemberId(),
                row.getAuthorDisplayName(),
                body,
                row.getVisibility().dbValue(),
                row.getStatus().dbValue(),
                hiddenNotice,
                recipe,
                video,
                isAuthor ? row.getVersion() : null,
                row.getCreatedAt(),
                row.getUpdatedAt(), row.getStatus() == PostStatus.PUBLISHED ? row.getCommentCount() : 0);
    }

    private static RecipeDraft toDraft(String id, PostRecipeInput input) {
        PostSourceInput src = input.source();
        SourceDraft sourceDraft = src == null ? null : new SourceDraft(src.title(), src.url(), src.accessedOn());

        List<IngredientLineDraft> lines = null;
        if (input.ingredients() != null) {
            lines = new ArrayList<>(input.ingredients().size());
            for (PostIngredientLineInput line : input.ingredients()) {
                lines.add(line == null
                        ? null
                        : new IngredientLineDraft(
                                line.ingredientId(),
                                line.amountText(),
                                line.unitId(),
                                line.role(),
                                line.optional()));
            }
        }
        return new RecipeDraft(
                id,
                input.title(),
                input.language(),
                input.cuisineId(),
                input.servings(),
                RecipeStatus.APPROVED.dbValue(),
                sourceDraft,
                List.of(),
                lines,
                input.steps());
    }

    private static List<RecipeIngredient> toEntityIngredients(List<IngredientLineDraft> drafts) {
        List<RecipeIngredient> lines = new ArrayList<>(drafts.size());
        for (int i = 0; i < drafts.size(); i++) {
            IngredientLineDraft d = drafts.get(i);
            lines.add(new RecipeIngredient(
                    i, d.ingredientId(), d.amountText(), d.unitId(), d.role(), Boolean.TRUE.equals(d.optional())));
        }
        return lines;
    }

    static ErrorResponseException validationFailed(List<FieldError> errors) {
        return PostQuerySupport.validationFailed(errors);
    }

    static ErrorResponseException staleVersion(MemberPostDto latest) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.CONFLICT, "Dữ liệu đã thay đổi. Hãy xem lại trước khi lưu.");
        pd.setProperty("code", "STALE_VERSION");
        if (latest != null) {
            pd.setProperty("latest", latest);
        }
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.CONFLICT, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }

    static ErrorResponseException recipeIdConflict() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.CONFLICT, "Không thể tạo mã công thức duy nhất. Vui lòng thử lại.");
        pd.setProperty("code", "RECIPE_ID_CONFLICT");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.CONFLICT, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }

    static ErrorResponseException tooManyRequests(long retryAfterSeconds) {
        return PostQuerySupport.tooManyRequests(retryAfterSeconds);
    }
}
