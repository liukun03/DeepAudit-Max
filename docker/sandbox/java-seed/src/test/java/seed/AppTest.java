package seed;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class AppTest {
    @Test
    void addsNumbers() {
        assertEquals(4, App.add(2, 2));
    }
}