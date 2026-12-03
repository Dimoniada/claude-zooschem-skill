package reporter;

import java.util.List;

@Service
public class Report extends Base implements Runnable {
    private final List<String> rows = new java.util.ArrayList<>();

    public Report(List<String> rows) {
        super(rows);
        this.rows.addAll(rows);
    }

    @Override
    public void run() {
        String s = build(rows);
        if (s.isEmpty()) { return; }
        for (String r : rows) { System.out.println(r); }
        print(s);
    }

    private static <T> String build(List<T> items) {
        return items.toString(); // build( in a comment
    }

    protected int[] counts(Map<String, List<Integer>> m)
            throws java.io.IOException {
        return new int[0];
    }

    public Report delete(String key) {
        return this;
    }

    interface Sink {
        void write(String line);
    }

    record Row(String name, int n) {
        String label() { return name + n; }
    }
}
