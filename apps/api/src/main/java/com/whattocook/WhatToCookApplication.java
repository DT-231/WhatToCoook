package com.whattocook;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;

@SpringBootApplication
@EnableJpaRepositories(considerNestedRepositories = true) // repo danh mục lồng trong CatalogRepositories
public class WhatToCookApplication {
    public static void main(String[] args) {
        SpringApplication.run(WhatToCookApplication.class, args);
    }
}
