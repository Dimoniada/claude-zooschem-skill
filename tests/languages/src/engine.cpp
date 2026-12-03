#include "engine.hpp"

namespace game {

Engine::Engine(int fps) : fps_(fps) {}

Engine::~Engine() {}

void Engine::tick(double dt)
{
    Clock c;
    if (dt > 0) { update(dt); }
    Engine::helper(dt);
}

double Engine::Clock::now() const { return 0.0; }

static void update(double dt) {}

}  // namespace game
