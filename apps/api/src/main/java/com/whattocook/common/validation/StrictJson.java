package com.whattocook.common.validation;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.JsonDeserializer;
import java.io.IOException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;

/**
 * Ranh giới JSON nghiêm ngặt cho model nháp dùng chung: chặn ép kiểu ngầm của Jackson
 * (vd. số thực sang Integer, chuỗi "true" sang Boolean, mảng/số sang String).
 */
public final class StrictJson {

    private StrictJson() {}

    public static final class StrictString extends JsonDeserializer<String> {
        @Override
        public String deserialize(JsonParser p, DeserializationContext ctxt) throws IOException {
            if (p.currentToken() != JsonToken.VALUE_STRING) {
                return (String) ctxt.handleUnexpectedToken(String.class, p);
            }
            return p.getText();
        }
    }

    public static final class StrictInteger extends JsonDeserializer<Integer> {
        @Override
        public Integer deserialize(JsonParser p, DeserializationContext ctxt) throws IOException {
            JsonToken token = p.currentToken();
            if (token != JsonToken.VALUE_NUMBER_INT && token != JsonToken.VALUE_NUMBER_FLOAT) {
                return (Integer) ctxt.handleUnexpectedToken(Integer.class, p);
            }
            BigDecimal decimal = p.getDecimalValue();
            try {
                return decimal.intValueExact();
            } catch (ArithmeticException ex) {
                return (Integer) ctxt.handleWeirdNumberValue(
                        Integer.class, decimal, "Cần số nguyên trong miền Integer");
            }
        }
    }

    public static final class StrictLong extends JsonDeserializer<Long> {
        @Override
        public Long deserialize(JsonParser p, DeserializationContext ctxt) throws IOException {
            JsonToken token = p.currentToken();
            if (token != JsonToken.VALUE_NUMBER_INT && token != JsonToken.VALUE_NUMBER_FLOAT) {
                return (Long) ctxt.handleUnexpectedToken(Long.class, p);
            }
            BigDecimal decimal = p.getDecimalValue();
            try {
                return decimal.longValueExact();
            } catch (ArithmeticException ex) {
                return (Long) ctxt.handleWeirdNumberValue(
                        Long.class, decimal, "Cần số nguyên trong miền Long");
            }
        }
    }

    public static final class StrictBoolean extends JsonDeserializer<Boolean> {
        @Override
        public Boolean deserialize(JsonParser p, DeserializationContext ctxt) throws IOException {
            return switch (p.currentToken()) {
                case VALUE_TRUE -> Boolean.TRUE;
                case VALUE_FALSE -> Boolean.FALSE;
                default -> (Boolean) ctxt.handleUnexpectedToken(Boolean.class, p);
            };
        }
    }

    public static final class StrictLocalDate extends JsonDeserializer<LocalDate> {
        @Override
        public LocalDate deserialize(JsonParser p, DeserializationContext ctxt) throws IOException {
            if (p.currentToken() != JsonToken.VALUE_STRING) {
                return (LocalDate) ctxt.handleUnexpectedToken(LocalDate.class, p);
            }
            String text = p.getText();
            try {
                return LocalDate.parse(text);
            } catch (DateTimeParseException ex) {
                return (LocalDate) ctxt.handleWeirdStringValue(LocalDate.class, text, "Cần định dạng ISO-8601 yyyy-MM-dd");
            }
        }
    }
}
