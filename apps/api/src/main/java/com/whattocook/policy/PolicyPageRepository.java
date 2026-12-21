package com.whattocook.policy;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PolicyPageRepository extends JpaRepository<PolicyPage, String> {

    List<PolicyPage> findAllByOrderByTypeAsc();
}
