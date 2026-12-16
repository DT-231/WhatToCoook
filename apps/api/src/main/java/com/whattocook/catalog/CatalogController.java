package com.whattocook.catalog;

import com.whattocook.catalog.CatalogRepositories.CuisineRepository;
import com.whattocook.catalog.CatalogRepositories.IngredientRepository;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import java.util.List;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/public/catalog")
public class CatalogController {

    public record Name(String vi, String en) {}

    public record IngredientDto(String id, Name name, List<String> aliases, boolean defaultAvailable) {}

    public record RefDto(String id, Name name) {}

    public record CatalogDto(List<IngredientDto> ingredients, List<RefDto> units, List<RefDto> cuisines) {}

    private final IngredientRepository ingredients;
    private final UnitRepository units;
    private final CuisineRepository cuisines;

    public CatalogController(IngredientRepository ingredients, UnitRepository units, CuisineRepository cuisines) {
        this.ingredients = ingredients;
        this.units = units;
        this.cuisines = cuisines;
    }

    @GetMapping
    @Transactional(readOnly = true)
    public CatalogDto get() {
        return new CatalogDto(
                ingredients.findAll().stream()
                        .map(i -> new IngredientDto(i.getId(), new Name(i.getNameVi(), i.getNameEn()),
                                List.copyOf(i.getAliases()), i.isDefaultAvailable()))
                        .toList(),
                units.findAll().stream().map(u -> new RefDto(u.getId(), new Name(u.getNameVi(), u.getNameEn()))).toList(),
                cuisines.findAll().stream().map(c -> new RefDto(c.getId(), new Name(c.getNameVi(), c.getNameEn()))).toList());
    }
}
