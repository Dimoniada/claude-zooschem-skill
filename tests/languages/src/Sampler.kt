package app.sampler

class Sampler(private val radius: Int) {
    fun color(x: Int): Int {
        val s = "fun fake() {"
        return x + radius
    }

    companion object {
        fun create(): Sampler = Sampler(4)
    }

    inner class Cache {
        fun clear() {}
    }
}

fun Sampler.scaled(k: Int): Int = color(k) * 2

object Registry {
    suspend fun load() {}
}
