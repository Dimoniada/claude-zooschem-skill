#pragma once
namespace game {

class Engine {
public:
    Engine(int fps);
    virtual ~Engine();
    void tick(double dt);
    int fps() const { return fps_; }
private:
    int fps_;
    struct Clock {
        double now() const;
    };
};

}  // namespace game
