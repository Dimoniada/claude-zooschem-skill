namespace Shop.Api
{
    public class Router : IRouter
    {
        public Router(IService s) { _s = s; }

        public async Task<int> HandleAsync(Request r)
        {
            var x = Compute(r);
            return await _s.Send(x);
        }

        private static int Compute(Request r) => r.Size;

        public int Count { get; set; }
    }

    public interface IRouter
    {
        Task<int> HandleAsync(Request r);
    }
}
