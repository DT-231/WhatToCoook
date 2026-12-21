package com.whattocook.policy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.whattocook.audit.AuditService;
import com.whattocook.common.ApiExceptionHandler;
import jakarta.persistence.EntityManager;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class PolicyControllersTest {

    private MockMvc publicMvc;
    private MockMvc adminMvc;
    private PolicyPage termsPage;
    private Optional<PolicyVersion> publishedTerms;
    private Optional<PolicyVersion> draftTerms;

    @BeforeEach
    void setUp() {
        termsPage = new PolicyPage();
        publishedTerms = Optional.empty();
        draftTerms = Optional.empty();

        PolicyPageRepository pageRepo = (PolicyPageRepository) Proxy.newProxyInstance(
                PolicyPageRepository.class.getClassLoader(),
                new Class<?>[] {PolicyPageRepository.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "findAllByOrderByTypeAsc" -> List.of(termsPage);
                    case "findById" -> "terms".equals(args[0]) ? Optional.of(termsPage) : Optional.empty();
                    case "existsById" -> "terms".equals(args[0]) || "privacy".equals(args[0]);
                    default -> throw new UnsupportedOperationException(method.getName());
                });

        PolicyVersionRepository versionRepo = (PolicyVersionRepository) Proxy.newProxyInstance(
                PolicyVersionRepository.class.getClassLoader(),
                new Class<?>[] {PolicyVersionRepository.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "findByLocaleAndStatusOrderByTypeAsc" ->
                        publishedTerms.map(List::of).orElseGet(List::of);
                    case "findByLocaleAndStatusIn" ->
                        draftTerms.map(List::of).orElseGet(List::of);
                    case "findByTypeAndLocaleAndStatus" -> {
                        PolicyStatus st = (PolicyStatus) args[2];
                        if (st == PolicyStatus.PUBLISHED && "terms".equals(args[0])) {
                            yield publishedTerms;
                        }
                        if (st == PolicyStatus.DRAFT && "terms".equals(args[0])) {
                            yield draftTerms;
                        }
                        yield Optional.empty();
                    }
                    case "findByTypeAndLocaleOrderByIdDesc" ->
                        new PageImpl<>(List.of(), (Pageable) args[2], 0);
                    default -> throw new UnsupportedOperationException(method.getName());
                });

        EntityManager em = (EntityManager) Proxy.newProxyInstance(
                EntityManager.class.getClassLoader(),
                new Class<?>[] {EntityManager.class},
                (proxy, method, args) -> {
                    if ("flush".equals(method.getName())) {
                        return null;
                    }
                    throw new UnsupportedOperationException(method.getName());
                });

        ObjectMapper mapper = Jackson2ObjectMapperBuilder.json()
                .featuresToDisable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .build();
        Clock fixedClock = Clock.fixed(Instant.parse("2026-12-21T06:00:00Z"), ZoneOffset.UTC);

        PolicyPublicService publicService = new PolicyPublicService(versionRepo);
        PolicyAdminService adminService = new PolicyAdminService(
                pageRepo, versionRepo, new PolicyValidator(), new AuditService(em), em, mapper, fixedClock);

        MappingJackson2HttpMessageConverter converter = new MappingJackson2HttpMessageConverter(mapper);
        publicMvc = MockMvcBuilders.standaloneSetup(new PolicyPublicController(publicService))
                .setControllerAdvice(new ApiExceptionHandler())
                .setMessageConverters(converter)
                .build();
        adminMvc = MockMvcBuilders.standaloneSetup(new PolicyAdminController(adminService))
                .setControllerAdvice(new ApiExceptionHandler())
                .setMessageConverters(converter)
                .build();
    }

    @Test
    void publicRejectsUnsupportedTypesAndReturns404WhenOnlyDraftExists() throws Exception {
        draftTerms = Optional.of(PolicyVersion.createDraft(
                "terms",
                "vi",
                "Bản nháp mật",
                "Nội dung nháp",
                "Tóm tắt nội bộ",
                "admin",
                Instant.parse("2026-12-21T05:00:00Z")));

        publicMvc.perform(get("/api/public/policies"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.items").isEmpty());

        publicMvc.perform(get("/api/public/policies/terms"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));

        publicMvc.perform(get("/api/public/policies/content"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    void publicReturnsAllowlistedFieldsOnlyWithoutInternalSummaryOrAuthor() throws Exception {
        publishedTerms = Optional.of(PolicyVersion.createPublished(
                "terms",
                "vi",
                "Điều khoản sử dụng",
                "# Giới thiệu\n\nNội dung kiểm thử.",
                "Tóm tắt nội bộ không được lộ",
                2,
                "po-admin",
                Instant.parse("2026-12-21T05:00:00Z")));

        publicMvc.perform(get("/api/public/policies/terms"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.type").value("terms"))
                .andExpect(jsonPath("$.locale").value("vi"))
                .andExpect(jsonPath("$.title").value("Điều khoản sử dụng"))
                .andExpect(jsonPath("$.versionNumber").value(2))
                .andExpect(jsonPath("$.changeSummary").doesNotExist())
                .andExpect(jsonPath("$.createdBy").doesNotExist())
                .andExpect(jsonPath("$.publishedBy").doesNotExist())
                .andExpect(jsonPath("$.status").doesNotExist())
                .andExpect(jsonPath("$.version").doesNotExist())
                .andExpect(jsonPath("$.id").doesNotExist());
    }

    @Test
    void adminRejectsStrictJsonCoercionAndPaginationBounds() throws Exception {
        TestingAuthenticationToken auth = new TestingAuthenticationToken("admin", "pw", "ROLE_ADMIN");

        adminMvc.perform(put("/api/admin/policies/terms/draft")
                        .principal(auth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":\"0\",\"title\":\"Điều khoản\",\"bodyMarkdown\":\"Nội dung\"}"))
                .andExpect(status().isBadRequest());

        adminMvc.perform(post("/api/admin/policies/terms/publish")
                        .principal(auth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":0,\"title\":123,\"bodyMarkdown\":\"Nội dung\"}"))
                .andExpect(status().isBadRequest());

        adminMvc.perform(get("/api/admin/policies/terms/versions?page=0&size=101").principal(auth))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));

        adminMvc.perform(get("/api/admin/policies/content").principal(auth))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));

        assertThat(termsPage).isNotNull();
    }
}
