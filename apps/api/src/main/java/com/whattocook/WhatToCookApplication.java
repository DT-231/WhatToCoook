package com.whattocook;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.Profiles;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;

@SpringBootApplication
@EnableJpaRepositories(considerNestedRepositories = true) // repo danh mục lồng trong CatalogRepositories
public class WhatToCookApplication {
    public static void main(String[] args) {
        ConfigurableApplicationContext context = SpringApplication.run(WhatToCookApplication.class, args);
        if (context.getEnvironment().acceptsProfiles(Profiles.of("import"))) {
            int exitCode = SpringApplication.exit(context);
            if (exitCode != 0) {
                System.exit(exitCode);
            }
        }
    }
}
