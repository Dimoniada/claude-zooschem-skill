package net

type Server struct {
	addr string
}

type Handler interface {
	Serve() error
}

func NewServer(addr string) *Server {
	return &Server{addr: addr}
}

func (s *Server) Start() error {
	go func() { s.loop() }()
	return nil
}

func (s Server) loop() {}

func Map[T any](xs []T) []T { return xs }
